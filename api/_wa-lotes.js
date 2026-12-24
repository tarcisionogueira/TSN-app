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
import { todosModelos, paraTela, preencher, enviarModelo } from './_wa-modelo-meta.js';
import { avisarNoCelular } from './_push-equipe.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const LOTE_POR_MINUTO = Math.max(1, Math.min(60, Number(process.env.WA_LOTE_POR_MINUTO) || 20));
// Códigos da Meta que significam "pare": limite de envio, número em restrição, qualidade.
// 13/12: orçamento de tempo do laço (cron a cada minuto, maxDuration 60 s — ver o laço).
const ORCAMENTO_LOTE_MS = 40000;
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

/**
 * LOTE DO EVENTO AO VIVO (15/12, dono: "usar esse mesmo, pois está ao vivo agora"). Lote cujo texto leva o link da sala
 * (app_config `wa_sala_palestra`) sai fora do horário comercial enquanto vale a pena entrar, e é CANCELADO depois:
 * "estamos ao vivo agora" não pode sair na manhã seguinte. 'ao_vivo' | 'vencido' | null (lote comum). Puro.
 */
const SALA_ATE_ANTES_DO_FIM_MS = 15 * 60e3;
export function loteDaSala(variaveis, cfg, agoraMs = Date.now()) {
  const codigo = String(cfg?.sala || '').split('/').pop();
  if (!codigo || !(variaveis || []).some((v) => String(v).includes(codigo))) return null;
  const ate = Date.parse(cfg.fim) - SALA_ATE_ANTES_DO_FIM_MS;
  if (!Number.isFinite(ate)) return null;
  if (agoraMs >= ate) return 'vencido';
  return agoraMs >= Date.parse(cfg.de) ? 'ao_vivo' : null;
}

/** Primeiro nome apresentável (MARIA DA SILVA → Maria); '' se não parece nome. */
export function primeiroNomeLote(nome) {
  const p = String(nome || '').trim().split(/\s+/)[0] || '';
  if (!/^[\p{L}'-]{2,20}$/u.test(p)) return '';
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

/** Variáveis de UM destinatário: a 1ª, se for o nome, vira o nome dele; no público 'palestra', a data vira a da sessão DELE (23/12). */
export function variaveisDaPessoa(fixas, rotulos, nome, origem = null) {
  const v = [...(fixas || [])];
  if (v.length && /nome/i.test(rotulos?.[0] || '')) v[0] = primeiroNomeLote(nome) || v[0];
  const s = /^palestra:\d{4}-(\d{2})-(\d{2})$/.exec(origem || '');
  if (s) (rotulos || []).forEach((r, i) => { if (/^data da palestra$/i.test(r) && i < v.length) v[i] = `${s[2]}/${s[1]}`; });
  return v;
}

/**
 * O modelo do lote pode sair? (23/12, dono: disparar a avaliação que a Meta ainda analisava.) Em análise = o lote ESPERA, sem
 * travar os outros. Quem esperou e voltou aprovado como MARKETING pausa: custa umas 9 vezes mais do que o dono viu. Puro.
 */
export const ESPERA_META = 'aguardando a Meta aprovar o modelo';
const ESPERA_MAX_MS = 10 * 86400e3;
export function situacaoDoModelo(lote, t, agora = Date.now()) {
  if (t?.status === 'PENDING') {
    return agora - Date.parse(lote.criado_em) > ESPERA_MAX_MS ? { pausar: 'a Meta não aprovou o modelo em 10 dias' } : { esperar: true };
  }
  if (t?.status !== 'APPROVED') return { pausar: 'o modelo não está aprovado na Meta' };
  if (lote.motivo_pausa === ESPERA_META && t.category === 'MARKETING') return { pausar: 'a Meta aprovou o modelo como marketing (mais caro que utilidade): confirme o custo antes de enviar' };
  return { enviar: true };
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
    const abertos = (await sb('GET', 'wa_lotes?status=eq.enviando&order=id.asc&limit=10&select=*')) || [];
    if (!abertos.length) { return { ok: true, lotes: 0 }; }
    const cfgSala = (await sb('GET', 'app_config?key=eq.wa_sala_palestra&select=value'))?.[0]?.value;
    let lote = null, sala = null, t = null, modelos = null; const aguardando = [];
    for (const l of abertos) {
    sala = loteDaSala(l.variaveis, typeof cfgSala === 'string' ? JSON.parse(cfgSala) : cfgSala);
    if (sala === 'vencido') {
      const fora = await sb('PATCH', `wa_lote_itens?lote_id=eq.${l.id}&status=eq.pendente&reivindicado_em=is.null&select=id`, { status: 'pulado', motivo: 'o evento ao vivo estava terminando' }, 'return=representation');
      await sb('PATCH', `wa_lotes?id=eq.${l.id}&status=eq.enviando`, { status: 'cancelado', motivo_pausa: 'o evento ao vivo estava terminando', concluido_em: new Date().toISOString() }, 'return=minimal');
      return { ok: true, lote: l.id, cancelado: 'evento ao vivo terminando', nao_enviados: fora?.length || 0 };
    }
    if (sala !== 'ao_vivo' && !emHorarioDeLote()) { aguardando.push({ lote: l.id, motivo: 'fora do horário comercial' }); continue; }
    modelos ||= await todosModelos();
    t = modelos.find((m) => m.name === l.modelo && m.status === 'APPROVED') || modelos.find((m) => m.name === l.modelo);
    const sit = situacaoDoModelo(l, t);
    if (sit.esperar) {
      if (l.motivo_pausa !== ESPERA_META) await sb('PATCH', `wa_lotes?id=eq.${l.id}&status=eq.enviando`, { motivo_pausa: ESPERA_META }, 'return=minimal');
      aguardando.push({ lote: l.id, motivo: ESPERA_META }); continue;
    }
    if (sit.pausar) {
      await sb('PATCH', `wa_lotes?id=eq.${l.id}&status=eq.enviando`, { status: 'pausado', motivo_pausa: sit.pausar }, 'return=minimal');
      await avisarNoCelular([l.criado_por], { title: 'Lote do WhatsApp pausado', body: `Lote #${l.id} (${l.modelo}): ${sit.pausar}. Nada mais foi enviado.`, url: '/atendimento/' });
      return { ok: false, lote: l.id, pausado: sit.pausar };
    }
    if (l.motivo_pausa) await sb('PATCH', `wa_lotes?id=eq.${l.id}&status=eq.enviando`, { motivo_pausa: null }, 'return=minimal');
    lote = l; break;
    }
    if (!lote) return { ok: true, aguardando };

    // 13/12 (bug bounty): a REIVINDICAÇÃO é `reivindicado_em` preenchido com o status ainda 'pendente' (sem estado novo
    // no check da tabela — trocá-lo exigiria DROP CONSTRAINT). Reivindicado há mais de 10 min = função morta entre
    // reivindicar e gravar o desfecho. Não volta para a fila: a Meta pode ter entregue, e reenviar mensagem PAGA é o
    // erro caro. Vira 'falhou' com o motivo "incerto" (o dono confere).
    const velho = new Date(Date.now() - 10 * 60000).toISOString();
    const incertos = await sb('PATCH', `wa_lote_itens?lote_id=eq.${lote.id}&status=eq.pendente&reivindicado_em=lt.${encodeURIComponent(velho)}&select=id`,
      { status: 'falhou', motivo: 'INCERTO: reivindicado há mais de 10 min sem desfecho gravado (função interrompida?) — pode ter saído; não reenviado' }, 'return=representation');
    if (incertos?.length) console.error('[wa-lotes] itens em estado incerto (não reenviados):', lote.id, incertos.map((x) => x.id).join(','));

    const itens = (await sb('GET', `wa_lote_itens?lote_id=eq.${lote.id}&status=eq.pendente&reivindicado_em=is.null&order=id.asc&limit=${sala === 'ao_vivo' ? 40 : LOTE_POR_MINUTO}&select=id,telefone,nome,origem`)) || [];
    if (!itens.length) {
      // Item reivindicado por outra rodada ainda em curso: o lote não acabou.
      const emCurso = (await sb('GET', `wa_lote_itens?lote_id=eq.${lote.id}&status=eq.pendente&reivindicado_em=not.is.null&select=id&limit=1`)) || [];
      if (emCurso.length) return { ok: true, lote: lote.id, aguardando: 'itens em envio por outra rodada', incertos: incertos?.length || 0 };
      await sb('PATCH', `wa_lotes?id=eq.${lote.id}&status=eq.enviando`, { status: 'concluido', concluido_em: new Date().toISOString() }, 'return=minimal');
      return { ok: true, lote: lote.id, concluido: true, incertos: incertos?.length || 0 };
    }
    const info = paraTela(t);
    let enviados = 0, falhas = 0, pausou = null, semTempo = 0, jaReivindicados = 0;
    const t0 = Date.now();
    // 15/12: 3 em paralelo foi usado só na palestra; o banco caiu logo depois de entrar no ar (a carga maior era a tela de
    // Atendimento recarregando a cada evento). Fica UM por vez.
    const fila = itens.entries();
    const trabalhar = async () => { for (const [i, it] of fila) {
      if (pausou) break;
      // 13/12: orçamento de tempo — o cron roda a cada minuto com maxDuration 60 s; parar em ~40 s deixa folga
      // para terminar o item em curso (Meta até 15 s) sem a Vercel matar a função no meio. O resto segue pendente.
      if (Date.now() - t0 > ORCAMENTO_LOTE_MS) { semTempo = semTempo || itens.length - i; break; }
      // 13/12: REIVINDICA antes de enviar (carimba reivindicado_em só se ainda estiver livre): duas rodadas
      // sobrepostas não mandam o mesmo modelo pago. Só quem mudou a linha segue.
      const meu = await sb('PATCH', `wa_lote_itens?id=eq.${it.id}&status=eq.pendente&reivindicado_em=is.null&select=id`,
        { reivindicado_em: new Date().toISOString() }, 'return=representation');
      if (!meu?.length) { jaReivindicados++; continue; }
      // Saiu do público entre a criação e agora (pediu para sair)? Não envia.
      // 13/12: falha de leitura ANTES do envio devolve o item a 'pendente' (nada saiu) e encerra a rodada com o motivo.
      let conv;
      try {
        // #707: com ou sem o nono dígito é a mesma pessoa (e o mesmo pedido de saída).
        const tel = await sb('POST', 'rpc/wa_tel_da_conversa', { p_tel: it.telefone });
        if (!tel) throw new Error('wa_tel_da_conversa sem resposta: sem conferir a saída, não envia');
        [conv] = (await sb('GET', `wa_conversas?telefone=eq.${encodeURIComponent(tel)}&select=optout_em,canal`)) || [];
      }
      catch (e) {
        console.error('[wa-lotes] leitura da conversa falhou antes do envio; item devolvido à fila', it.id, e?.message || e);
        await sb('PATCH', `wa_lote_itens?id=eq.${it.id}&status=eq.pendente`, { reivindicado_em: null }, 'return=minimal')
          .catch((e2) => console.error('[wa-lotes] item não devolvido à fila (vira falhou INCERTO em 10 min)', it.id, e2?.message || e2));
        throw e;
      }
      if (conv?.optout_em) { await sb('PATCH', `wa_lote_itens?id=eq.${it.id}`, { status: 'pulado', motivo: 'pediu para sair' }, 'return=minimal'); continue; }
      const vars = variaveisDaPessoa(lote.variaveis, info.rotulos, it.nome, it.origem);
      let wamid;
      try {
        wamid = await enviarModelo(it.telefone, t, vars, lote.botao_url);
      } catch (e) {
        falhas++;
        console.warn('[wa-lotes] Meta recusou', it.id, e?.message || e);
        await sb('PATCH', `wa_lote_itens?id=eq.${it.id}`, { status: 'falhou', motivo: String(e?.message || e).slice(0, 300) }, 'return=minimal')
          .catch((e2) => console.error('[wa-lotes] não gravei a falha do item (fica reivindicado → falhou INCERTO em 10 min)', it.id, e2?.message || e2));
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
        // O item fica reivindicado (não volta à fila, então não é reenviado); pausa para o dono conferir.
        console.error('[wa-lotes] enviado mas não gravado', it.id, e?.message || e);
        pausou = `item ${it.id} saiu (wamid ${wamid}) mas não foi marcado como enviado — confira antes de retomar`;
        break;
      }
      // Espelhos (13/12): falha aqui não pode interromper o lote nem esconder o motivo.
      if (!conv) await sb('POST', 'wa_conversas?on_conflict=telefone', { telefone: it.telefone, nome: it.nome || null, canal: 'oficial', atualizado_em: agora }, 'resolution=ignore-duplicates,return=minimal')
        .catch((e) => console.error('[wa-lotes] conversa não espelhada', it.id, e?.message || e));
      const texto = `📋 Modelo "${t.name}" (lote #${lote.id} · ${lote.criado_por_nome || 'equipe'}):\n${preencher(info.corpo, vars)}${info.botoes.length ? `\n\n[${info.botoes.join(' · ')}]` : ''}`;
      await sb('POST', 'wa_mensagens?on_conflict=wamid', {
        wamid, telefone: it.telefone, canal: 'oficial', direcao: 'enviada', autor: 'equipe', tipo: 'template', texto, ocorrido_em: agora,
      }, 'resolution=ignore-duplicates,return=minimal')
        .catch((e) => console.error('[wa-lotes] mensagem não espelhada no painel', it.id, e?.message || e));
    } };
    const fim = await Promise.allSettled([trabalhar()]);
    const erro = fim.find((f) => f.status === 'rejected');
    if (erro && !pausou) throw erro.reason;
    if (pausou) {
      await sb('PATCH', `wa_lotes?id=eq.${lote.id}`, { status: 'pausado', motivo_pausa: pausou }, 'return=minimal');
      await avisarNoCelular([lote.criado_por], { title: 'Lote do WhatsApp pausado pela Meta', body: `Lote #${lote.id}: ${pausou}. Os que faltam ficaram na fila.`, url: '/atendimento/' });
    }
    return { ok: true, lote: lote.id, enviados, falhas, pausou, sem_tempo: semTempo, ja_reivindicados: jaReivindicados, incertos: incertos?.length || 0 };
  }
}
