/**
 * LIGAÇÃO ATIVA PELO WHATSAPP OFICIAL (15/12, dono: só ligar, nunca receber; até R$ 50/mês) — peças do servidor usadas
 * pela rota da tela (wa-ligacao.js), pelo webhook (evento `calls`) e pelo cron do respondedor (ligação esquecida).
 * Seguro para Edge (só fetch). O áudio vai direto entre o navegador e a Meta; aqui passa só a sinalização.
 */
const GRAPH = 'https://graph.facebook.com/v21.0';
const TOQUE_MAX_MS = 2 * 60000;
export const TEXTO_PEDIDO = 'Podemos te ligar por aqui, pelo WhatsApp? A ligação é gravada e transcrita para registro do atendimento. Toque abaixo para autorizar.';
// 16/12 (dono): interesse confirmado na Assessoria → a equipe assume e liga; o pedido de autorização sai junto.
export const TEXTO_PEDIDO_ASSESSORIA = 'Para a nossa equipe da Assessoria entrar em contato com você, podemos te ligar por aqui, pelo WhatsApp? A ligação é gravada e transcrita para registro do atendimento. Toque abaixo para autorizar.';
export const LIBERADA_SEMPRE = '9999-12-31T00:00:00Z';

/** Chamada à Graph. Nunca lança: { ok } ou { erro, code }. `incerto` = não sei se a Meta executou. */
export async function graphLigacao(metodo, caminho, corpo, { token = process.env.WA_TOKEN, phoneId = process.env.WA_PHONE_NUMBER_ID, fetchImpl = fetch } = {}) {
  try {
    const r = await fetchImpl(`${GRAPH}/${phoneId}/${caminho}`, {
      method: metodo, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || j.error) {
      return { erro: `Meta ${r.status}: ${j?.error?.error_user_msg || j?.error?.message || 'corpo ilegível'}`.slice(0, 250), code: j?.error?.code, incerto: !j?.error };
    }
    return { ok: j };
  } catch (e) { return { erro: `rede: ${e?.message || e}`.slice(0, 200), incerto: true }; }
}

export const acaoNaLigacao = (callId, action, opts) => graphLigacao('POST', 'calls', { messaging_product: 'whatsapp', call_id: callId, action }, opts);

/** Só número do Brasil: a tarifa configurada é a do Brasil, e outro país custa mais. */
export const telefoneLigavel = (t) => /^55\d{10,11}$/.test(String(t || ''));

/** Resposta de /call_permissions em termos da tela. */
export function lerPermissao(j) {
  const st = j?.permission?.status;
  if (!st) return null;
  const pode = (n) => (j.actions || []).find((a) => a.action_name === n)?.can_perform_action;
  return { status: st, expira_em: j.permission.expiration_time ? new Date(Number(j.permission.expiration_time) * 1000).toISOString() : null,
    pode_ligar: st !== 'no_permission' && pode('start_call') !== false, pode_pedir: pode('send_call_permission_request') !== false };
}

/** Até quando está liberado ligar, para a etiqueta da fila (null = não está). Função pura. */
export function liberadaAte(p) {
  if (!p || p.status === 'no_permission') return null;
  return p.status === 'permanent' ? LIBERADA_SEMPRE : p.expira_em;
}

const plano = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const RE_PEDE_LIGACAO = new RegExp([
  '\\bme (liga|ligue|ligar|ligam|liguem|telefona|telefone)\\b', '\\b(liga|ligue|liguem) (pra|para) mim\\b',
  '\\b(pode|podem|poderia|poderiam|consegue|conseguem) (me |nos )?(ligar|telefonar)\\b',
  '\\b(quero|queria|prefiro|aceito|aguardo|espero|gostaria de|pode ser) (receber )?(a |uma |sua |essa |por |de )*ligac(ao|oes)\\b',
  '\\b(falar|conversar|resolver|explicar|atender|atendimento)\\b[^.!?\\n]{0,25}\\bpor (telefone|ligacao|chamada)\\b',
].join('|'));
const RE_NAO_LIGAR = /\b(nao|nem|sem|evite|pare|parem)\b[^.!?\n]{0,30}\b(lig(a|ar|ue|uem|am|acao|acoes|ando)|telefon\w*)\b/;
const RE_OFERECEMOS = /\b(posso|podemos|quer que|prefere que)\b[^.!\n]{0,40}\b(lig(ar|ue|uemos)|ligacao)\b|\bte (ligo|ligamos)\b/;
const RE_ACEITA = /^(sim|pode|podem|claro|quero|aceito|ok(ay)?|certo|beleza|blz|perfeito|com certeza|por favor)\b/;

const RE_VIDEO = /\b(video|meet|meeting|reuniao|videochamada|videoconferencia)\b/;
const RE_ESCOLHEU_LIGACAO = /\b(lig(a|ar|ue|uem|acao|acoes)|telefone|telefonema|chamada|primeira)\b/;
/** A nossa última mensagem perguntou "ligação ou reunião por vídeo"? Função pura. */
export const perguntouPreferencia = (nossa = '') => plano(nossa).split(/(?<=[.!?\n])/).some((f) => f.includes('?') && RE_VIDEO.test(f) && /\b(lig(ar|ue|uem|uemos|acao)|telefone)\b/.test(f));

/** A pessoa pediu ligação, ou aceitou a que a gente ofereceu na mensagem anterior? Função pura. */
export function pediuLigacao(textos, nossaUltima = '') {
  const ts = [].concat(textos || []).map(plano).filter(Boolean);
  if (ts.some((t) => RE_NAO_LIGAR.test(t))) return false;
  if (ts.some((t) => RE_PEDE_LIGACAO.test(t))) return true;
  // "Prefere que a gente te ligue ou uma reunião por vídeo?" (23/12): só vale a escolha clara; "sim" e "tanto faz" não escolhem.
  if (perguntouPreferencia(nossaUltima)) return ts.some((t) => RE_ESCOLHEU_LIGACAO.test(t)) && !ts.some((t) => RE_VIDEO.test(t));
  // "Sim" só vale como aceite se for resposta curta a uma oferta de ligação.
  return RE_OFERECEMOS.test(plano(nossaUltima)) && ts.some((t) => t.length <= 60 && !t.includes('?') && RE_ACEITA.test(t.trim()));
}

/**
 * SIM POR ESCRITO (24/12, caso Wyron): a pessoa leu o pedido e digitou "Sim" em vez de tocar no botão. Para a Meta isso não autoriza
 * nada, e com a equipe conduzindo ninguém avisava. A orientação sai uma vez por pedido.
 */
export const TIPO_ORIENTACAO = 'orientacao_ligacao';
export const TEXTO_ORIENTACAO = 'Falta só um toque para liberar a ligação: suba até a mensagem em que pedimos para te ligar, toque no botão dela e escolha permitir. O WhatsApp só libera pelo botão, não pela resposta escrita.';
const RE_PEDIDO = /^📞 Pedido de autorização/;
const semMarca = (t) => String(t || '').replace(/^\s*\[áudio\]\s*/i, '');

/** Todas as falas são só o aceite/pedido da ligação? (aí a orientação responde tudo). Função pura. */
export const soAceitouLigacao = (falas, nossaUltima = '') => falas.length > 0 && falas.every((f) => pediuLigacao([semMarca(f)], nossaUltima));

/**
 * O que houve depois do último pedido. `msgs` = mensagens da conversa em qualquer ordem. Devolve null (sem pedido, ou ela respondeu
 * pelo botão) ou { orientada, resposta: { texto, em } | null }. Função pura.
 */
export function depoisDoPedido(msgs) {
  const t = (m) => Date.parse(m.ocorrido_em || m.criado_em) || 0;
  const ord = [...(msgs || [])].sort((a, b) => t(a) - t(b));
  const i = ord.findLastIndex((m) => m.direcao === 'enviada' && RE_PEDIDO.test(m.texto || ''));
  if (i < 0) return null;
  let nossa = ord[i].texto, orientada = false, resposta = null;
  for (const m of ord.slice(i + 1)) {
    if (m.direcao === 'enviada') { if (m.tipo === TIPO_ORIENTACAO) orientada = true; else nossa = m.texto || ''; continue; }
    if (/^📞 (Não a|A)utorizou/.test(m.texto || '')) return null;
    if (pediuLigacao([semMarca(m.texto)], nossa)) resposta = { texto: semMarca(m.texto).slice(0, 80), em: m.ocorrido_em || m.criado_em };
  }
  return { orientada, resposta };
}

/** Manda o pedido de autorização da Meta. { wamid } ou { erro }. */
export async function enviarPedidoLigacao(telefone, graph = graphLigacao, texto = TEXTO_PEDIDO) {
  const r = await graph('POST', 'messages', { messaging_product: 'whatsapp', recipient_type: 'individual', to: telefone, type: 'interactive',
    interactive: { type: 'call_permission_request', action: { name: 'call_permission_request' }, body: { text: texto } } });
  const wamid = r.ok?.messages?.[0]?.id;
  return wamid ? { wamid } : { erro: r.erro || 'A Meta não confirmou o envio do pedido.' };
}

/**
 * PEDIDO AUTOMÁTICO (15/12, dono): a pessoa pediu/aceitou ligação → o pedido de autorização sai na hora, dentro da janela
 * gratuita, sem esperar alguém abrir o Atendimento. Não assume o chamado nem pausa a IA. Quem decide se pode pedir é a Meta
 * (1 por dia, 2 em 7 dias). Devolve 'pedido' | 'ja_pedido' | 'liberada' | null (não se aplica).
 */
export async function pedirLigacaoAutomatico(sb, conv, graph = graphLigacao, agora = Date.now(), texto = TEXTO_PEDIDO) {
  if (!conv?.chamado_id || conv.canal !== 'oficial' || conv.optout_em || !telefoneLigavel(conv.telefone)) return null;
  if (!(agora - Date.parse(conv.ultima_msg_deles_em || '') < 24 * 3600000)) return null;
  const c = await graph('GET', `call_permissions?user_wa_id=${conv.telefone}`);
  const p = c.ok ? lerPermissao(c.ok) : null;
  if (!p) throw new Error(`autorização ilegível na Meta: ${c.erro || 'sem status'}`);
  if (p.status !== 'no_permission') return 'liberada';
  if (!p.pode_pedir) return 'ja_pedido';
  const r = await enviarPedidoLigacao(conv.telefone, graph, texto);
  if (r.erro) throw new Error(r.erro);
  await registrarNaConversa(sb, { chamadoId: conv.chamado_id, telefone: conv.telefone, wamid: r.wamid, texto: `📞 Pedido de autorização para ligar: “${texto}”`, automatico: true })
    .catch((e) => console.error('[wa-ligacao] pedido automático enviado, registro falhou:', e?.message || e));
  return 'pedido';
}

/** O que a IA precisa saber depois do pedido automático. Função pura. */
export function textoPedidoParaIa(estado) {
  if (!estado) return '';
  const caso = {
    pedido: 'O sistema ACABOU de mandar, nesta conversa, o pedido de autorização para ligar pelo WhatsApp. Diga em uma frase que o pedido está logo acima e que é só tocar nele e permitir.',
    ja_pedido: 'O pedido de autorização para ligar JÁ foi mandado nesta conversa e ela ainda não tocou nele. Diga em uma frase que é só procurar o pedido acima e permitir.',
    liberada: 'Ela JÁ autorizou a ligação e a equipe foi avisada. Diga em uma frase que o pedido de ligação está registrado.',
  }[estado];
  return `\n\n## LIGAÇÃO (siga; vale sobre QUANDO PEDIR UMA PESSOA, CAMPANHA DA ASSESSORIA e AGENDA DA REUNIÃO): a pessoa pediu ou aceitou uma ligação. ${caso} NÃO prometa horário, prazo nem quem vai ligar, não ofereça horário de reunião junto e não use [[ESCALAR]] por causa disso. Depois siga ajudando no assunto dela por aqui.`;
}

/** value do webhook `calls` → eventos prontos para a RPC wa_ligacao_evento. Função pura. */
export function eventosDeLigacao(v = {}) {
  const out = [];
  for (const c of v.calls || []) {
    if (!c?.id) continue;
    if (c.direction === 'USER_INITIATED') { if (c.event === 'connect') out.push({ tipo: 'recebida', call_id: String(c.id) }); continue; }
    const uuid = /^[0-9a-f-]{36}$/i.test(String(c.biz_opaque_callback_data || '')) ? c.biz_opaque_callback_data : null;
    if (c.event === 'connect') out.push({ tipo: 'connect', call_id: String(c.id), id: uuid, sdp: c.session?.sdp || null });
    else if (c.event === 'terminate') {
      const dur = Number(c.duration);
      out.push({ tipo: 'terminate', call_id: String(c.id), id: uuid, duracao: c.duration != null && Number.isFinite(dur) ? Math.round(dur) : null,
        motivo: c.errors?.[0]?.message || v.errors?.[0]?.message || null });
    }
  }
  for (const s of v.statuses || []) {
    const t = { RINGING: 'ringing', ACCEPTED: 'accepted', REJECTED: 'rejected' }[String(s?.status || '').toUpperCase()];
    if (s?.id && t) out.push({ tipo: t, call_id: String(s.id), id: null });
  }
  return out;
}

export function textoLigacao({ status, duracao_s: d }) {
  if (d > 0) return `📞 Ligação pelo WhatsApp: ${d >= 60 ? `${Math.floor(d / 60)} min ` : ''}${d % 60} s`;
  return status === 'recusada' ? '📞 Ligação pelo WhatsApp: recusada' : '📞 Ligação pelo WhatsApp: não atendida';
}

/** Grava no histórico do chamado e da conversa (a IA também precisa saber que houve ligação). */
export async function registrarNaConversa(sb, { chamadoId, telefone, wamid, texto, autorId, autorNome, automatico = false }) {
  const [m] = (await sb('POST', 'chamados_mensagens?select=id', { chamado_id: chamadoId, ...(automatico ? { autor_nome: 'Fred · Assistente BidPro', autor_tipo: 'ia' } : { autor_id: autorId, autor_nome: autorNome || 'Equipe', autor_tipo: 'atendente' }), conteudo: texto, canal: 'whatsapp' }, 'return=representation')) || [];
  if (!m?.id) throw new Error('mensagem do chamado não gravada');
  await sb('POST', 'wa_mensagens?on_conflict=wamid', { wamid, telefone, canal: 'oficial', direcao: 'enviada', ...(automatico ? { autor: 'ia', tipo: 'pedido_ligacao' } : { autor: 'equipe' }), texto, ocorrido_em: new Date().toISOString(), chamado_msg_id: m.id }, 'resolution=ignore-duplicates,return=minimal');
}

/** Aplica um evento. Lança se o banco falhar (o webhook devolve 500 e a Meta reentrega). */
export async function aplicarEvento(sb, e, graph = acaoNaLigacao) {
  if (e.tipo === 'recebida') {
    // Receber está desligado (botão oculto). Se ainda assim entrar uma, recusa na hora: tocar no vazio é pior.
    const r = await graph(e.call_id, 'reject');
    if (r.erro) console.warn('[wa-ligacao] chamada recebida não recusada:', r.erro);
    return null;
  }
  const r = await sb('POST', 'rpc/wa_ligacao_evento', { p_call_id: e.call_id || null, p_id: e.id || null, p_tipo: e.tipo, p_sdp: e.sdp || null,
    p_duracao: e.duracao ?? null, p_motivo: e.motivo || null, p_estimado: !!e.estimado });
  if (!r) { console.warn('[wa-ligacao] evento de ligação que não é nossa:', e.tipo); return null; }
  if (r.orfa) {
    // A tela já tinha desistido quando a Meta conectou: encerra, para não ficar cobrando sem ninguém na linha.
    const t = await graph(e.call_id, 'terminate');
    if (t.erro) console.error('[wa-ligacao] ligação órfã não encerrada:', t.erro);
  }
  if (r.registrar && r.call_id) {
    await registrarNaConversa(sb, { chamadoId: r.chamado_id, telefone: r.telefone, wamid: r.call_id, texto: textoLigacao(r), autorId: r.iniciada_por, autorNome: r.nome })
      .catch((err) => console.error('[wa-ligacao] ligação encerrada mas fora do histórico:', err?.message || err));
  }
  return r;
}

/** Deve ser encerrada à força? (aba fechada, aviso da Meta perdido, tempo máximo). Função pura. */
export function ligacaoEsquecida(l, agora = Date.now()) {
  if (l.encerrar_pedido_em) return agora - Date.parse(l.encerrar_pedido_em) > TOQUE_MAX_MS;
  if (l.atendida_em) return agora - Date.parse(l.atendida_em) > l.max_segundos * 1000;
  return agora - Date.parse(l.criado_em) > TOQUE_MAX_MS;
}

/** Rede de segurança no cron de 5 min. */
export async function encerrarEsquecidas(sb, graph = acaoNaLigacao) {
  const abertas = (await sb('GET', 'wa_ligacoes?encerrada_em=is.null&select=id,call_id,criado_em,atendida_em,encerrar_pedido_em,max_segundos&limit=50')) || [];
  let n = 0;
  for (const l of abertas.filter((x) => ligacaoEsquecida(x))) {
    if (l.call_id) {
      const r = await graph(l.call_id, 'terminate');
      if (r.erro) console.warn('[wa-ligacao] encerrar esquecida (pode já ter acabado):', r.erro);
      // Não sei se parou: deixa aberta, segurando a reserva do teto, e tenta de novo na próxima rodada.
      if (r.incerto) continue;
    }
    await aplicarEvento(sb, { tipo: 'terminate', call_id: l.call_id, id: l.id, estimado: true, motivo: 'encerrada pelo sistema' }, graph);
    n++;
  }
  return n;
}
