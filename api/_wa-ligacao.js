/**
 * LIGAÇÃO ATIVA PELO WHATSAPP OFICIAL (15/12, dono: só ligar, nunca receber; até R$ 50/mês) — peças do servidor usadas
 * pela rota da tela (wa-ligacao.js), pelo webhook (evento `calls`) e pelo cron do respondedor (ligação esquecida).
 * Seguro para Edge (só fetch). O áudio vai direto entre o navegador e a Meta; aqui passa só a sinalização.
 */
const GRAPH = 'https://graph.facebook.com/v21.0';
const TOQUE_MAX_MS = 2 * 60000;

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
export async function registrarNaConversa(sb, { chamadoId, telefone, wamid, texto, autorId, autorNome }) {
  const [m] = (await sb('POST', 'chamados_mensagens?select=id', { chamado_id: chamadoId, autor_id: autorId, autor_nome: autorNome || 'Equipe', autor_tipo: 'atendente', conteudo: texto, canal: 'whatsapp' }, 'return=representation')) || [];
  if (!m?.id) throw new Error('mensagem do chamado não gravada');
  await sb('POST', 'wa_mensagens?on_conflict=wamid', { wamid, telefone, canal: 'oficial', direcao: 'enviada', autor: 'equipe', texto, ocorrido_em: new Date().toISOString(), chamado_msg_id: m.id }, 'resolution=ignore-duplicates,return=minimal');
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
