/**
 * /api/agenda-equipe — bloquear, liberar, confirmar e cancelar horários da reunião de Assessoria (23/12, dono). Só admin.
 * GET  → próximos 21 dias com o estado de cada horário.
 * POST { acao: 'bloquear'|'liberar'|'confirmar', id }
 *   bloquear com lead no horário NÃO bloqueia: devolve o nome e o texto da mudança para o dono aprovar.
 * POST { acao: 'cancelar', id, reservado_em, bloquear, texto } → solta a reserva (e bloqueia, se pedido) e manda o texto aprovado.
 *   Texto só sai com a janela de 24 h aberta e sem descadastro; quando não sai, a resposta diz por quê.
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };
import { getUser, getUserRoleById } from './_auth.js';
import { cancelarEventoAgenda, atualizarEventoAgenda } from './_gcal.js';
import { enviarTextoWhatsapp, canalDaConversa } from './_whatsapp-envio.js';
import { acharConversa, janelaAberta, nomeDaConversaAgenda, textoMudanca, escolherOpcoes, livresAgora } from './_wa-agenda.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000),
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) } });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

async function listar() {
  const de = encodeURIComponent(new Date().toISOString()); const ate = encodeURIComponent(new Date(Date.now() + 21 * 86400e3).toISOString());
  const [agenda, slots] = await Promise.all([
    sb('GET', `agenda_avaliacao?inicio=gt.${de}&inicio=lt.${ate}&select=id,inicio,ativo,reservado_em,estado,nome,expira_em&order=inicio.asc&limit=300`),
    sb('GET', `slots_reuniao?data_hora=gt.${de}&data_hora=lt.${ate}&disponivel=eq.false&select=data_hora,reservado_por&limit=300`)]);
  const ocupados = new Map(slots.map((s) => [Date.parse(s.data_hora), s]));
  return agenda.map((a) => {
    const s = ocupados.get(Date.parse(a.inicio));
    const situacao = a.reservado_em ? a.estado || 'reservada' : s?.reservado_por ? 'analista' : !a.ativo || s ? 'bloqueado' : 'livre';
    return { id: a.id, inicio: a.inicio, situacao, ...(a.reservado_em ? { nome: a.nome, reservado_em: a.reservado_em, expira_em: a.expira_em } : {}) };
  });
}

async function mandarTexto(reserva, texto) {
  if (!texto) return { enviado: false, motivo: 'você preferiu não enviar mensagem' };
  const conv = await acharConversa(sb, reserva.telefone);
  if (!conv) return { enviado: false, motivo: 'não há conversa no WhatsApp com esta pessoa' };
  if (conv.optout_em) return { enviado: false, motivo: 'a pessoa pediu para não receber mensagens' };
  if (!janelaAberta(conv)) return { enviado: false, motivo: 'a janela de 24 h do WhatsApp está fechada' };
  const canal = canalDaConversa(conv);
  const wamid = await enviarTextoWhatsapp(conv.telefone, texto, { canal });
  if (!wamid) return { enviado: false, motivo: 'o WhatsApp não aceitou o envio' };
  await sb('POST', 'wa_mensagens?on_conflict=wamid', { wamid, telefone: conv.telefone, canal, direcao: 'enviada', autor: 'ia', tipo: 'agenda_mudanca', texto, ocorrido_em: new Date().toISOString() }, 'resolution=ignore-duplicates,return=minimal')
    .catch((e) => console.error('[agenda-equipe] mensagem enviada e não espelhada:', e?.message || e));
  return { enviado: true };
}

export default async function handler(req, res) {
  if (!SB || !SVC) return res.status(500).json({ error: 'Supabase não configurado' });
  res.setHeader('Cache-Control', 'no-store');
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Não autenticado' });
  try {
    if (await getUserRoleById(user.id) !== 'admin') return res.status(403).json({ error: 'Só o administrador' });
    if (req.method === 'GET') return res.status(200).json({ horarios: await listar() });
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    if (!Number.isInteger(b.id)) return res.status(400).json({ error: 'Escolha um horário.' });
    if (b.acao === 'bloquear') {
      const r = await sb('POST', 'rpc/agenda_bloquear', { p_id: b.id });
      if (r?.ok) return res.status(200).json({ ok: true });
      if (r?.motivo !== 'tem_lead') return res.status(409).json({ error: 'Não consegui bloquear este horário.' });
      const conv = await acharConversa(sb, r.reserva.telefone);
      return res.status(200).json({ ok: false, aprovar: true, nome: r.reserva.nome || conv?.nome || 'Lead', inicio: r.reserva.inicio, reservado_em: r.reserva.reservado_em,
        texto: textoMudanca(nomeDaConversaAgenda(conv, r.reserva), r.reserva, escolherOpcoes(await livresAgora(sb))) });
    }
    if (b.acao === 'liberar') {
      const r = await sb('POST', 'rpc/agenda_liberar', { p_id: b.id });
      return r?.ok ? res.status(200).json({ ok: true }) : res.status(409).json({ error: 'Este horário tem reunião marcada: cancele antes de liberar.' });
    }
    if (b.acao === 'confirmar') {
      const r = await sb('POST', 'rpc/agenda_confirmar', { p_id: b.id });
      if (!r?.ok) return res.status(409).json({ error: 'A reserva não existe mais. Atualize a lista.' });
      const v = r.reserva;
      if (v.gcal_evento_id && !r.ja_era) await atualizarEventoAgenda(v.gcal_evento_id, { titulo: `Reunião de Assessoria BidPro: ${v.nome || 'Lead'}`, convidados: v.email ? [{ email: v.email, nome: v.nome }] : [] })
        .catch((e) => console.error('[agenda-equipe] evento não atualizado:', e?.message || e));
      return res.status(200).json({ ok: true });
    }
    if (b.acao === 'cancelar') {
      const [atual] = await sb('GET', `agenda_avaliacao?id=eq.${b.id}&reservado_em=not.is.null&select=id,reservado_em`);
      if (!atual || Date.parse(atual.reservado_em) !== Date.parse(b.reservado_em)) return res.status(409).json({ error: 'A reserva mudou. Atualize a lista.' });
      const r = await sb('POST', 'rpc/agenda_cancelar', { p_id: b.id, p_motivo: 'cancelada pela equipe', p_bloquear: b.bloquear === true });
      if (!r?.ok) return res.status(409).json({ error: 'A reserva mudou. Atualize a lista.' });
      if (r.reserva.gcal_evento_id) await cancelarEventoAgenda(r.reserva.gcal_evento_id);
      const m = await mandarTexto(r.reserva, String(b.texto || '').trim().slice(0, 1500)).catch((e) => ({ enviado: false, motivo: String(e?.message || e).slice(0, 160) }));
      return res.status(200).json({ ok: true, ...m });
    }
    return res.status(400).json({ error: 'Ação desconhecida' });
  } catch (e) {
    console.error('[agenda-equipe]', e?.message || e);
    return res.status(502).json({ error: 'Não consegui ler ou gravar a agenda agora. Tente de novo.' });
  }
}
