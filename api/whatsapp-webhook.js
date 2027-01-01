/**
 * /api/whatsapp-webhook — ESCUTA do WhatsApp oficial (Cloud API da Meta). Grava e sai.
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * GET  — devolve o `hub.challenge` da verificação do webhook no painel da Meta; sem `hub.mode`
 *        responde o ESTADO da configuração (nomes das envs que faltam, nunca valores).
 * POST — valida `X-Hub-Signature-256` sobre o corpo CRU, grava em `wa_conversas`/`wa_mensagens`
 *        e acorda o respondedor (`api/whatsapp-responder.js`) sem esperar por ele.
 *
 * Mesmo desenho do `instagram-webhook.js`, pelos mesmos motivos (ler o cabeçalho de lá):
 *  - EDGE, porque o HMAC é sobre os BYTES que a Meta mandou — no Node o corpo chega parseado
 *    e `JSON.stringify` não devolve os mesmos bytes;
 *  - SÓ GRAVA: a Meta exige 200 rápido e REENTREGA quando demora; IA leva segundos. O
 *    respondedor é acordado via `waitUntil` (latência de segundos) e há um cron de 5 min como
 *    rede de segurança — mensagem nunca fica sem resposta porque um disparo se perdeu;
 *  - ESCUTAR É SEMPRE; RESPONDER depende de `WA_BOT_ATIVO=1` (lá no respondedor).
 *
 * EVENTOS DA CONTA (10/12): qualquer `field` que não seja mensagem (qualidade do número,
 * reclassificação/status/qualidade de modelo, alertas) vira linha em `wa_eventos_conta`; os
 * críticos mandam push ao dono. Resumo no ritual: `select * from wa_saude();`.
 *
 * TRÊS TIPOS DE EVENTO chegam no campo `messages`/`smb_message_echoes`:
 *  - `messages[]`   — a PESSOA escreveu → linha 'recebida', `resposta_status='pendente'`;
 *  - `statuses[]`   — sent/delivered/read/failed de uma mensagem NOSSA → atualiza a entrega;
 *  - `message_echoes[]` (coexistência: o número também está no app WhatsApp Business) — a
 *    EQUIPE respondeu pelo celular → grava como 'equipe' e PAUSA a IA naquela conversa por
 *    12 h. Sem isso a IA atropelaria o humano que acabou de assumir.
 *
 * ENVS (o repositório é PÚBLICO — nomes, nunca valores):
 *   WA_VERIFY_TOKEN — hub.challenge da verificação.
 *   WA_APP_SECRET   — assina as entregas (Chave secreta do app, Configurações → Básico).
 *                     Se o app da Meta for o MESMO do Instagram, `IG_APP_SECRET` também vale.
 * Sem segredo, recusa tudo: webhook que aceita sem assinatura é um `insert` público.
 */
export const config = { runtime: 'edge' };

import { registrarAlerta } from './_alertas.js';
import { RE_VEIO_DO_EMAIL } from './_wa-origem-email.js';
import { avisarNoCelular, atendentePadraoWa } from './_push-equipe.js';
import { eventosDeLigacao, aplicarEvento, LIBERADA_SEMPRE } from './_wa-ligacao.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const VERIFY_TOKEN = process.env.WA_VERIFY_TOKEN;
const SEGREDOS = [
  ['WA_APP_SECRET', process.env.WA_APP_SECRET],
  ['IG_APP_SECRET', process.env.IG_APP_SECRET],
].filter(([, v]) => !!v);
const PAUSA_HUMANO_MS = 12 * 3600 * 1000;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

async function sb(method, path, body, prefer) {
  const res = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`PostgREST ${res.status} em ${path.split('?')[0]}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

// ─── HMAC (tempo constante) ──────────────────────────────────────────────────────────
function igual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
export async function assinaturaWaConfere(bytes, header, segredos = SEGREDOS.map(([, v]) => v)) {
  const m = /^sha256=([0-9a-f]{64})$/i.exec(String(header || '').trim());
  if (!m) return false;
  for (const segredo of segredos) {
    const chave = await crypto.subtle.importKey('raw', new TextEncoder().encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', chave, bytes));
    const hex = Array.from(sig).map((b) => b.toString(16).padStart(2, '0')).join('');
    if (igual(hex, m[1].toLowerCase())) return true;
  }
  return false;
}

// `timestamp` do WhatsApp vem em SEGUNDOS (string). Implausível → null (a fila usa criado_em).
export function carimboWa(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n < 1e11 ? n * 1000 : n;
  if (ms < 978307200000 || ms > 4102444800000) return null;
  return new Date(ms).toISOString();
}

// Texto legível de qualquer tipo de mensagem. Mídia/localização/etc. viram um marcador — a IA
// precisa saber que a pessoa mandou ALGO (e pedir em texto), não receber um vazio.
export function textoDaMensagem(m) {
  if (!m) return null;
  if (m.type === 'text') return m.text?.body ?? null;
  if (m.type === 'button') return m.button?.text ?? null;
  if (m.type === 'interactive') return m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || null;
  if (['image', 'video', 'document', 'audio', 'sticker'].includes(m.type)) {
    const leg = m[m.type]?.caption;
    return `[${m.type === 'audio' ? 'áudio' : m.type === 'image' ? 'imagem' : m.type === 'document' ? 'documento' : m.type === 'sticker' ? 'figurinha' : 'vídeo'}${leg ? `: ${leg}` : ''}]`;
  }
  if (m.type === 'location') return '[localização]';
  if (m.type === 'reaction') return null;            // reação não é mensagem a responder
  return `[${m.type || 'mensagem'}]`;
}

/** Extrai tudo de um corpo de webhook. Função pura (testável sem rede).
 *  `numeroDestino` (13/12): o phone_number_id deste app (WA_PHONE_NUMBER_ID). Entrega cujo
 *  `value.metadata.phone_number_id` é OUTRO número é descartada — é de outra operação (a holding tem número
 *  e app próprios) e não pode virar conversa nem resposta do BidPro. Sem metadata (eventos de conta) segue. */
export function lerEntregaWa(corpo, numeroDestino) {
  const conversas = new Map();   // telefone → { telefone, nome?, ultima_msg_deles_em?, ia_pausada_ate? }
  const mensagens = [];
  const statuses = [];
  const eventos = [];
  const ligacoes = [];
  let ignoradas = 0;
  for (const entry of Array.isArray(corpo?.entry) ? corpo.entry : []) {
    for (const ch of Array.isArray(entry?.changes) ? entry.changes : []) {
      const v = ch?.value || {};
      const destino = v.metadata?.phone_number_id ? String(v.metadata.phone_number_id) : '';
      if (numeroDestino && destino && destino !== String(numeroDestino)) { ignoradas += 1; continue; }
      // FREIOS DO NÚMERO (10/12, arena): qualidade do número, reclassificação e status/qualidade de
      // modelo chegam em `field`s próprios. Antes eram descartados — o rebaixamento aconteceria em
      // silêncio. Agora todo `field` que não é mensagem vira linha em `wa_eventos_conta`.
      // LIGAÇÃO (15/12): sinalização das chamadas que a equipe fez (api/_wa-ligacao.js). Não é alerta da conta.
      if (ch?.field === 'calls') { ligacoes.push(...eventosDeLigacao(v)); continue; }
      if (ch?.field && ch.field !== 'messages' && ch.field !== 'smb_message_echoes') {
        eventos.push(eventoDaConta(ch.field, v));
        continue;
      }
      const nomes = new Map((v.contacts || []).map((c) => [String(c.wa_id), c.profile?.name || null]));
      for (const m of v.messages || []) {
        const tel = String(m.from || '').replace(/\D/g, '');
        // Resposta ao pedido de ligação (15/12): entra na conversa para a equipe ver, mas não é pergunta para a IA responder
        // e não mexe na janela de 24 h (a pessoa tocou num botão, não escreveu).
        const perm = m.interactive?.call_permission_reply;
        if (perm && tel && m.id) {
          // Até quando vale: a etiqueta "liberado" da fila (15/12). Sem a data da Meta, 7 dias da resposta.
          const fim = Number(perm.expiration_timestamp) * 1000 || (Date.parse(carimboWa(m.timestamp) || '') || Date.now()) + 7 * 86400000;
          conversas.set(tel, { ...(conversas.get(tel) || { telefone: tel }), ligacao_liberada_ate: perm.response !== 'accept' ? null : perm.is_permanent ? LIBERADA_SEMPRE : new Date(fim).toISOString() });
          mensagens.push({ wamid: String(m.id), telefone: tel, direcao: 'recebida', autor: 'pessoa', tipo: 'interactive', ocorrido_em: carimboWa(m.timestamp), resposta_status: 'ignorada', resposta_erro: 'resposta ao pedido de ligação',
            texto: perm.response === 'accept' ? `📞 Autorizou a ligação pelo WhatsApp${perm.is_permanent ? '' : ' (por 7 dias)'}` : '📞 Não autorizou a ligação pelo WhatsApp' });
          continue;
        }
        // Reação com emoji (24/12, dono: ver o que a pessoa enviou): aparece na conversa, mas não é pergunta para a IA nem abre a janela de 24 h.
        // Sem emoji = a pessoa tirou a reação.
        if (m.type === 'reaction') {
          const emoji = String(m.reaction?.emoji || '').slice(0, 16);
          if (tel && m.id && emoji) {
            if (!conversas.has(tel)) conversas.set(tel, { telefone: tel });
            mensagens.push({ wamid: String(m.id), telefone: tel, direcao: 'recebida', autor: 'pessoa', tipo: 'reaction', texto: `Reagiu com ${emoji}`, ocorrido_em: carimboWa(m.timestamp), resposta_status: 'ignorada', resposta_erro: 'reação com emoji' });
          }
          continue;
        }
        const texto = textoDaMensagem(m);
        if (!tel || !m.id || texto == null) continue;
        const quando = carimboWa(m.timestamp);
        const c = conversas.get(tel) || { telefone: tel };
        if (nomes.get(tel)) c.nome = nomes.get(tel);
        if (!c.ultima_msg_deles_em || (quando || '') > c.ultima_msg_deles_em) c.ultima_msg_deles_em = quando || new Date().toISOString();
        // Veio de anúncio "Clique para o WhatsApp" (01/10): a Meta manda `referral` SÓ na 1ª
        // mensagem. Sem gravar aqui, gasto do anúncio e conversa nunca se encontram (wa_funil).
        if (m.referral && typeof m.referral === 'object') {
          const r = m.referral;
          c.origem = { source_type: r.source_type || null, source_id: r.source_id || null, source_url: r.source_url || null, headline: r.headline ? String(r.headline).slice(0, 200) : null, ctwa_clid: r.ctwa_clid || null };
          c.origem_em = quando || new Date().toISOString();
        }
        // Botão do WhatsApp no e-mail de oportunidades (29/12): coluna própria, porque `origem` significa anúncio pago.
        if (RE_VEIO_DO_EMAIL.test(texto)) c.email_origem_em = quando || new Date().toISOString();
        conversas.set(tel, c);
        // Foto/PDF (10/12): guarda o id da Meta para o comprovante de parcela ser arquivado (api/_wa-parcelas.js).
        // Áudio (11/12): o mesmo id, para o responder transcrever (api/_wa-audio.js).
        const md = ['image', 'document', 'audio', 'sticker', 'video'].includes(m.type) && m[m.type]?.id ? { id: String(m[m.type].id), mime: m[m.type].mime_type || null, nome: m.document?.filename || null } : null;
        // Resposta citando uma mensagem nossa (botão de modelo): o id citado diz A QUAL indicação/parcela ela responde (12/12).
        const ctx = m.context?.id ? { contexto_wamid: String(m.context.id) } : null;
        mensagens.push({ wamid: String(m.id), telefone: tel, direcao: 'recebida', autor: 'pessoa', tipo: m.type || 'text', texto, ocorrido_em: quando, resposta_status: 'pendente', ...(md ? { midia: md } : {}), ...(ctx || {}) });
      }
      for (const e of v.message_echoes || []) {
        const tel = String(e.to || '').replace(/\D/g, '');
        if (!tel || !e.id) continue;
        const quando = carimboWa(e.timestamp);
        const c = conversas.get(tel) || { telefone: tel };
        c.ia_pausada_ate = new Date(Date.parse(quando || new Date().toISOString()) + PAUSA_HUMANO_MS).toISOString();
        conversas.set(tel, c);
        mensagens.push({ wamid: String(e.id), telefone: tel, direcao: 'enviada', autor: 'equipe', tipo: e.type || 'text', texto: textoDaMensagem(e), ocorrido_em: quando });
      }
      for (const s of v.statuses || []) {
        if (s?.id && s?.status) {
          const erro = s.errors?.[0];
          statuses.push({
            wamid: String(s.id), status: String(s.status),
            erro: erro ? String(erro.title || erro.message || 'erro').slice(0, 200) : null,
            erro_codigo: Number.isFinite(Number(erro?.code)) ? Number(erro.code) : null,
            // categoria COBRADA (marketing/utility/service...): é aqui que a reclassificação vira fatura.
            preco_categoria: s.pricing?.category ? String(s.pricing.category).slice(0, 40) : null,
          });
        }
      }
    }
  }
  return { conversas: [...conversas.values()], mensagens, statuses, eventos, ligacoes, ignoradas };
}

const RUINS_MODELO = new Set(['REJECTED', 'PAUSED', 'DISABLED', 'FLAGGED', 'REINSTATED_PAUSED']);
const RUINS_NUMERO = new Set(['FLAGGED', 'DOWNGRADE']);

/** Um `field` de conta da Meta → linha de `wa_eventos_conta`. Função pura. */
export function eventoDaConta(campo, v = {}) {
  let chave = v.message_template_name || v.display_phone_number || null;
  let evento = v.event || null;
  let critico = false;
  if (campo === 'template_category_update') {
    evento = `${v.previous_category || '?'} -> ${v.new_category || v.correct_category || '?'}`;
    critico = true;                         // utilidade virando marketing multiplica o custo
  } else if (campo === 'message_template_status_update') {
    critico = RUINS_MODELO.has(String(v.event || '').toUpperCase());
    if (v.reason && v.reason !== 'NONE') evento = `${v.event} (${v.reason})`;
  } else if (campo === 'message_template_quality_update') {
    evento = `${v.previous_quality_score || '?'} -> ${v.new_quality_score || '?'}`;
    critico = ['RED', 'YELLOW'].includes(String(v.new_quality_score || '').toUpperCase());
  } else if (campo === 'phone_number_quality_update') {
    critico = RUINS_NUMERO.has(String(v.event || '').toUpperCase());
    if (v.current_limit) evento = `${v.event} (${v.current_limit})`;
  } else if (/alert|ban|restriction|violation/i.test(campo) || /ban|restrict|disable|violation/i.test(JSON.stringify(v).slice(0, 2000))) {
    critico = true;
  }
  return { campo: String(campo).slice(0, 80), chave: chave ? String(chave).slice(0, 120) : null, evento: evento ? String(evento).slice(0, 200) : null, critico, detalhe: v };
}

function numerosTesteWa(env = process.env.WA_BOT_TESTE) {
  return String(env || '').split(',').map((t) => t.replace(/\D/g, '')).filter((t) => t.length >= 10);
}

/**
 * AVISO NO CELULAR (10/12, dono: "sempre direcionar a interação para o Romualdo"). Quando a IA NÃO
 * vai responder esta pessoa — bot desligado para o número, humano assumiu, ou chamado esperando
 * atendente — o atendente do chamado (ou o padrão) recebe push. Com a IA respondendo, não avisa
 * (quem avisa é o respondedor, na escalada e no lead quente).
 */
async function avisarAtendentes(mensagens) {
  const tels = [...new Set(mensagens.filter((m) => m.direcao === 'recebida').map((m) => m.telefone))];
  if (!tels.length) return;
  const botLigado = process.env.WA_BOT_ATIVO === '1';
  const teste = new Set(botLigado ? [] : numerosTesteWa());
  const convs = await sb('GET', `wa_conversas?telefone=in.(${tels.map(encodeURIComponent).join(',')})&select=telefone,nome,chamado_id,ia_pausada_ate,optout_em`) || [];
  const chIds = convs.map((c) => c.chamado_id).filter(Boolean);
  const chs = chIds.length ? (await sb('GET', `chamados?id=in.(${chIds.join(',')})&select=id,status,atendente_id`) || []) : [];
  const chPorId = new Map(chs.map((c) => [c.id, c]));
  let padrao;
  for (const c of convs) {
    const ch = chPorId.get(c.chamado_id);
    const iaResponde = (botLigado || teste.has(c.telefone))
      && !(c.ia_pausada_ate && Date.parse(c.ia_pausada_ate) > Date.now())
      && !(ch && ['em_atendimento', 'aguardando_atendente'].includes(ch.status));
    // Autorizou a ligação: a vez é da equipe, mesmo com a IA conduzindo.
    const autorizou = mensagens.some((m) => m.telefone === c.telefone && /^📞 Autorizou/.test(m.texto || ''));
    if (iaResponde && !autorizou) continue;
    let destino = ch?.atendente_id;
    if (!destino) { padrao = padrao === undefined ? await atendentePadraoWa() : padrao; destino = padrao?.id; }
    const ultima = mensagens.filter((m) => m.telefone === c.telefone && m.direcao === 'recebida').pop();
    const r = await avisarNoCelular([destino], {
      title: autorizou ? `📞 Pode ligar para ${c.nome || 'o contato'}` : `💬 WhatsApp · ${c.nome || 'novo contato'}`,
      body: ultima?.texto || 'Nova mensagem',
      url: '/atendimento/#/atendimento',
      tag: `wa-${c.chamado_id || c.telefone}`,
    });
    if (!r.enviados) console.warn('[wa] mensagem sem IA e sem aviso no celular:', r.motivo || 'push não entregue');
  }
}

/** Modelos cuja APROVAÇÃO o dono pediu para saber (01/01/2027: a campanha do R$ 1 espera por ela). Recusa já é evento crítico. Pura. */
const AVISAR_APROVADO = { pro_primeiro_mes: 'A mensagem do Investidor Pro por R$ 1 foi aprovada. A campanha já pode começar quando você quiser.' };
export const avisosDeAprovacao = (eventos = []) => eventos.filter((e) => e.campo === 'message_template_status_update' && /^APPROVED\b/i.test(e.evento || '') && AVISAR_APROVADO[e.chave])
  .map((e) => ({ title: '✅ WhatsApp: a Meta aprovou', body: AVISAR_APROVADO[e.chave], url: '/atendimento/#/atendimento', tag: `meta-aprovou-${e.chave}` }));

async function avisarEventosCriticos(eventos) {
  for (const aviso of avisosDeAprovacao(eventos)) {
    const donos = await sb('GET', 'perfis?role=eq.admin&select=id') || [];
    const r = await avisarNoCelular(donos.map((a) => a.id), aviso);
    if (!r.enviados) console.error('[wa] aprovação da Meta sem aviso no celular:', r.motivo || 'push não entregue');
  }
  const criticos = eventos.filter((e) => e.critico);
  if (!criticos.length) return;
  for (const e of criticos) console.error('[wa] EVENTO CRÍTICO da conta:', e.campo, e.chave || '', e.evento || '');
  // 11/12 (dono): entra na CENTRAL DE ALERTAS como crítico (ela mesma manda o push ao dono, 1x a cada 12 h por
  // evento). Só se a central não respondeu é que o push direto abaixo sai.
  let todosRegistrados = true;
  for (const e of criticos) {
    const a = await registrarAlerta({ chave: `meta:${e.campo}:${e.chave || ''}`.slice(0, 200), origem: 'whatsapp', nivel: 'critico',
      titulo: `WhatsApp oficial: ${e.campo.replace(/_/g, ' ')}`, detalhe: `${e.chave || ''} ${e.evento || ''}`.trim() || null });
    if (!a.registrado) todosRegistrados = false;
  }
  if (todosRegistrados) return;
  const admins = await sb('GET', 'perfis?role=eq.admin&select=id') || [];
  await avisarNoCelular(admins.map((a) => a.id), {
    title: '⚠️ WhatsApp oficial: alerta da Meta',
    body: criticos.map((e) => `${e.campo.replace(/_/g, ' ')}: ${e.chave || ''} ${e.evento || ''}`.trim()).join(' · '),
    url: '/#/atendimento',
    tag: 'wa-conta',
  });
}

export default async function handler(req, ctx) {
  if (req.method === 'GET') {
    const q = new URL(req.url).searchParams;
    if (q.get('hub.mode') === 'subscribe' && VERIFY_TOKEN && q.get('hub.verify_token') === VERIFY_TOKEN) {
      return new Response(q.get('hub.challenge') || '', { status: 200, headers: { 'Content-Type': 'text/plain' } });
    }
    if (!q.get('hub.mode')) {
      const falta = [
        ['WA_APP_SECRET (ou IG_APP_SECRET, se for o mesmo app)', SEGREDOS.length > 0],
        ['WA_VERIFY_TOKEN', !!VERIFY_TOKEN],
        ['WA_TOKEN (envio)', !!process.env.WA_TOKEN],
        ['WA_PHONE_NUMBER_ID (envio)', !!process.env.WA_PHONE_NUMBER_ID],
      ].filter(([, ok]) => !ok).map(([n]) => n);
      return json({ ok: true, service: 'whatsapp-webhook', escuta: falta.filter((n) => !/envio/.test(n)).length === 0, responde: process.env.WA_BOT_ATIVO === '1', falta });
    }
    return new Response('forbidden', { status: 403 });
  }
  if (req.method !== 'POST') return json({ error: 'Método não permitido' }, 405);
  if (!SB || !SVC) return json({ error: 'Supabase não configurado' }, 500);
  if (!SEGREDOS.length) { console.error('[wa] sem segredo de assinatura — entrega recusada'); return json({ error: 'Webhook não configurado' }, 500); }

  const bytes = await req.arrayBuffer();
  if (!(await assinaturaWaConfere(bytes, req.headers.get('x-hub-signature-256')))) {
    console.warn(`[wa] assinatura não fecha com nenhuma das ${SEGREDOS.length} chave(s)`);
    return json({ error: 'Não autorizado' }, 401);
  }
  let corpo;
  try { corpo = JSON.parse(new TextDecoder().decode(bytes)); }
  catch (e) { console.error('[wa] corpo assinado mas ilegível:', String(e?.message || e)); return json({ ok: true, ignorado: 'corpo_ilegivel' }); }

  const { conversas, mensagens, statuses, eventos, ligacoes, ignoradas } = lerEntregaWa(corpo, (process.env.WA_PHONE_NUMBER_ID || '').trim() || undefined);
  if (ignoradas) console.warn(`[wa] ${ignoradas} entrega(s) para outro número ignorada(s) (não é o WA_PHONE_NUMBER_ID deste app)`);
  const agora = new Date().toISOString();
  try {
    // #707: número antigo chega SEM o nono dígito; passa a usar o telefone da conversa que já existe. O gatilho
    // `wa_unifica_telefone` garante o mesmo no banco; aqui é para os avisos abaixo acharem a conversa certa.
    for (const c of conversas) {
      const tel = await sb('POST', 'rpc/wa_tel_da_conversa', { p_tel: c.telefone });
      if (!tel || tel === c.telefone) continue;
      for (const m of mensagens) if (m.telefone === c.telefone) m.telefone = tel;
      c.telefone = tel;
    }
    // Conversa antes da mensagem (FK). merge-duplicates só atualiza as chaves PRESENTES — por isso
    // `nome`/`ia_pausada_ate` só entram quando esta entrega os trouxe (não apaga o que já havia).
    // Uma a uma: o upsert em lote do PostgREST exige as MESMAS chaves em todo objeto, e aqui
    // elas variam de propósito (entrega é pequena — normalmente 1 mensagem).
    // canal: a resposta a esta pessoa volta pelo número oficial (29/11 — dois canais convivem).
    for (const c of conversas) await sb('POST', 'wa_conversas?on_conflict=telefone', { ...c, canal: 'oficial', atualizado_em: agora }, 'resolution=merge-duplicates,return=minimal');
    // ignore-duplicates: a Meta REENTREGA; o UNIQUE de wamid transforma reentrega em no-op.
    for (const m of mensagens) await sb('POST', 'wa_mensagens?on_conflict=wamid', { ...m, canal: 'oficial' }, 'resolution=ignore-duplicates,return=minimal');
    for (const s of statuses) {
      await sb('PATCH', `wa_mensagens?wamid=eq.${encodeURIComponent(s.wamid)}`, {
        status_entrega: s.status,
        ...(s.erro ? { resposta_erro: s.erro } : {}),
        ...(s.erro_codigo != null ? { erro_codigo: s.erro_codigo } : {}),
        ...(s.preco_categoria ? { preco_categoria: s.preco_categoria } : {}),
      }, 'return=minimal');
    }
    for (const e of eventos) await sb('POST', 'wa_eventos_conta', e, 'return=minimal');
    for (const l of ligacoes) await aplicarEvento(sb, l);
  } catch (e) {
    // 500 de propósito: a Meta reentrega, e o UNIQUE garante que a segunda vez não duplica.
    console.error('[wa] gravação falhou:', e?.message || e);
    return json({ error: 'falha ao gravar' }, 500);
  }

  // Acorda o respondedor sem segurar o 200 da Meta. Sem `waitUntil` (ou se falhar), o cron de
  // 5 min pega a mesma fila — a pendência está no banco, não neste disparo.
  const recebidas = mensagens.filter((m) => m.direcao === 'recebida').length;
  if (recebidas && process.env.CRON_SECRET && typeof ctx?.waitUntil === 'function') {
    const base = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
    ctx.waitUntil(fetch(`${base}/api/whatsapp-responder`, { method: 'POST', headers: { 'x-cron-secret': process.env.CRON_SECRET } })
      .then((r) => { if (!r.ok) console.warn('[wa] respondedor devolveu', r.status, '— o cron cobre'); })
      .catch((e) => console.warn('[wa] não acordei o respondedor (o cron cobre):', e?.message || e)));
  }
  // Avisos no celular (atendente e, em alerta da Meta, o dono) — depois do 200, nunca o atrasam.
  const avisos = Promise.all([
    avisarAtendentes(mensagens).catch((e) => console.warn('[wa] aviso ao atendente falhou:', e?.message || e)),
    avisarEventosCriticos(eventos).catch((e) => console.warn('[wa] aviso de evento crítico falhou:', e?.message || e)),
  ]);
  if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(avisos); else await avisos;
  return json({ ok: true, mensagens: mensagens.length, statuses: statuses.length, eventos: eventos.length });
}
