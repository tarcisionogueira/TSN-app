/**
 * _wa-lotes — envia os LOTES de modelo do WhatsApp oficial (10/12). Roda a cada minuto DENTRO do
 * whatsapp-disparos-cron: o projeto está no teto de 100 crons da Vercel (o deploy com um cron
 * próprio falhou por isso).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * A tela de Atendimento (dono) cria o lote com `wa_lote_criar`: um modelo aprovado + um público
 * (cadastrados, pagantes, leads da Homio, quem já conversou). Aqui sai aos poucos:
 *  - só em horário comercial (seg–sáb, 9h–20h de Brasília): mensagem de marketing de madrugada
 *    vira denúncia, e denúncia derruba a qualidade do número;
 *  - até LOTE_POR_MINUTO por rodada;
 *  - {{1}} com rótulo "nome" é trocado pelo primeiro nome de cada pessoa; sem nome, vale o que o
 *    dono digitou;
 *  - a Meta recusando por LIMITE ou QUALIDADE (131048, 130429, 368…) PAUSA o lote e avisa o dono
 *    no celular — insistir nessa hora é o que leva o número a ser restringido;
 *  - cada item termina com prova: enviado (wamid), pulado (motivo) ou falhou (erro da Meta).
 * A conversa nasce como 'saudacao' (não entra na fila de pendentes); quando a pessoa responder,
 * o gatilho `wa_espelhar_no_chamado` abre o chamado para o atendente padrão, e a IA (se ligada)
 * responde — por isso o lote NÃO pausa a IA, ao contrário do envio individual.
 */
import { modelosAprovados, paraTela, preencher, enviarModelo } from './_wa-modelo-meta.js';
import { avisarNoCelular } from './_push-equipe.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const LOTE_POR_MINUTO = Math.max(1, Math.min(60, Number(process.env.WA_LOTE_POR_MINUTO) || 20));
// Códigos da Meta que significam "pare": limite de envio, número em restrição, qualidade.
const CODIGOS_PARAR = new Set([4, 80007, 130429, 131048, 131056, 368, 131031]);

async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

export function emHorarioDeLote(agora = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23', weekday: 'short' })
    .formatToParts(agora).map((x) => [x.type, x.value]));
  const hora = Number(p.hour);
  return p.weekday !== 'Sun' && hora >= 9 && hora < 20;
}

/** Primeiro nome apresentável (MARIA DA SILVA → Maria); '' se não parece nome. */
export function primeiroNomeLote(nome) {
  const p = String(nome || '').trim().split(/\s+/)[0] || '';
  if (!/^[\p{L}'-]{2,20}$/u.test(p)) return '';
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

/** Variáveis de UM destinatário: a 1ª, se for o nome, vira o nome dele; o resto é fixo. */
export function variaveisDaPessoa(fixas, rotulos, nome) {
  const v = [...(fixas || [])];
  if (v.length && /nome/i.test(rotulos?.[0] || '')) v[0] = primeiroNomeLote(nome) || v[0];
  return v;
}

/** Uma rodada: até LOTE_POR_MINUTO envios do lote mais antigo em andamento. Devolve o resumo. */
export async function processarLotes() {
  if (!SB || !SVC) return { erro: 'Supabase não configurado' };
  if (!(process.env.WA_TOKEN || '').trim()) return { pulado: 'WA_TOKEN ausente' };
  // CAMPANHAS vencidas (10/12) viram lote aqui mesmo (sem cron novo — o projeto está no teto de 100).
  let campanhas = null;
  try { campanhas = await sb('POST', 'rpc/wa_campanhas_disparar', {}); }
  catch (e) { console.warn('[wa-lotes] campanhas não disparadas:', e?.message || e); campanhas = { erro: String(e?.message || e).slice(0, 160) }; }
  const r = await enviarLoteDaVez();
  return campanhas?.disparadas || campanhas?.erro ? { ...r, campanhas } : r;
}

async function enviarLoteDaVez() {
  {
    const [lote] = (await sb('GET', 'wa_lotes?status=eq.enviando&order=id.asc&limit=1&select=*')) || [];
    if (!lote) { return { ok: true, lotes: 0 }; }
    if (!emHorarioDeLote()) { return { ok: true, lote: lote.id, aguardando: 'fora do horário comercial' }; }

    const itens = (await sb('GET', `wa_lote_itens?lote_id=eq.${lote.id}&status=eq.pendente&order=id.asc&limit=${LOTE_POR_MINUTO}&select=id,telefone,nome`)) || [];
    if (!itens.length) {
      await sb('PATCH', `wa_lotes?id=eq.${lote.id}&status=eq.enviando`, { status: 'concluido', concluido_em: new Date().toISOString() }, 'return=minimal');
      return { ok: true, lote: lote.id, concluido: true };
    }
    const t = (await modelosAprovados()).find((m) => m.name === lote.modelo);
    if (!t) {
      await sb('PATCH', `wa_lotes?id=eq.${lote.id}`, { status: 'pausado', motivo_pausa: 'modelo deixou de estar aprovado na Meta' }, 'return=minimal');
      await avisarNoCelular([lote.criado_por], { title: 'Lote do WhatsApp pausado', body: `O modelo "${lote.modelo}" não está mais aprovado na Meta. Nada mais foi enviado.`, url: '/atendimento/' });
      return { ok: false, lote: lote.id, pausado: 'modelo não aprovado' };
    }
    const info = paraTela(t);
    let enviados = 0, falhas = 0, pausou = null;
    for (const it of itens) {
      // Saiu do público entre a criação e agora (pediu para sair)? Não envia.
      const [conv] = (await sb('GET', `wa_conversas?telefone=eq.${it.telefone}&select=optout_em,canal`)) || [];
      if (conv?.optout_em) { await sb('PATCH', `wa_lote_itens?id=eq.${it.id}`, { status: 'pulado', motivo: 'pediu para sair' }, 'return=minimal'); continue; }
      const vars = variaveisDaPessoa(lote.variaveis, info.rotulos, it.nome);
      let wamid;
      try {
        wamid = await enviarModelo(it.telefone, t, vars, lote.botao_url);
      } catch (e) {
        falhas++;
        console.warn('[wa-lotes] Meta recusou', it.id, e?.message || e);
        await sb('PATCH', `wa_lote_itens?id=eq.${it.id}`, { status: 'falhou', motivo: String(e?.message || e).slice(0, 300) }, 'return=minimal')
          .catch((e2) => console.error('[wa-lotes] não gravei a falha do item', it.id, e2?.message || e2));
        if (CODIGOS_PARAR.has(Number(e?.codigo))) { pausou = String(e?.message || e).slice(0, 200); break; }
        continue;
      }
      // Saiu: daqui em diante um erro de gravação NÃO pode virar "falhou" (a pessoa recebeu). Grava o
      // item primeiro — é ele que impede reenvio — e o resto é espelho.
      const agora = new Date().toISOString();
      enviados++;
      try {
        await sb('PATCH', `wa_lote_itens?id=eq.${it.id}`, { status: 'enviado', wamid, enviado_em: agora }, 'return=minimal');
      } catch (e) {
        // Item enviado que continua "pendente" seria REENVIADO no minuto seguinte. Pausa o lote.
        console.error('[wa-lotes] enviado mas não gravado', it.id, e?.message || e);
        pausou = `item ${it.id} saiu (wamid ${wamid}) mas não foi marcado como enviado — confira antes de retomar`;
        break;
      }
      if (!conv) await sb('POST', 'wa_conversas?on_conflict=telefone', { telefone: it.telefone, nome: it.nome || null, canal: 'oficial', atualizado_em: agora }, 'resolution=ignore-duplicates,return=minimal');
      const texto = `📋 Modelo "${t.name}" (lote #${lote.id} · ${lote.criado_por_nome || 'equipe'}):\n${preencher(info.corpo, vars)}${info.botoes.length ? `\n\n[${info.botoes.join(' · ')}]` : ''}`;
      await sb('POST', 'wa_mensagens?on_conflict=wamid', {
        wamid, telefone: it.telefone, canal: 'oficial', direcao: 'enviada', autor: 'equipe', tipo: 'template', texto, ocorrido_em: agora,
      }, 'resolution=ignore-duplicates,return=minimal');
    }
    if (pausou) {
      await sb('PATCH', `wa_lotes?id=eq.${lote.id}`, { status: 'pausado', motivo_pausa: pausou }, 'return=minimal');
      await avisarNoCelular([lote.criado_por], { title: 'Lote do WhatsApp pausado pela Meta', body: `Lote #${lote.id}: ${pausou}. Os que faltam ficaram na fila.`, url: '/atendimento/' });
    }
    return { ok: true, lote: lote.id, enviados, falhas, pausou };
  }
}
