/**
 * /api/agenda-reunioes — a agenda das reuniões individuais da Assessoria dentro do Atendimento (23/12, dono: "um campo
 * para a gente poder acessar essa agenda e o link da reunião"). Só equipe que atende (admin, analista, consultor).
 *
 * GET  → a grade (6 horários por dia útil), dos últimos 14 dias aos próximos 21, com quem marcou, o link da sala, a
 *        situação da transcrição e da análise; e os leads quentes para a Assessoria que ainda não têm reunião.
 * POST { acao: 'marcar', inicio, chamado_id | telefone, nome, email?, assunto? } → reserva já confirmada (a equipe combinou
 *        com a pessoa), com sala própria. NÃO manda mensagem a ninguém: a tela entrega o texto com o link para enviar.
 * POST { acao: 'criar_sala', id } → sala própria do Meet com transcrição para reserva que ficou no link fixo do horário. Se a pessoa
 *        já recebeu o link antigo, o novo vai pelo WhatsApp na hora; sem como avisar, a sala NÃO é trocada (28/12: duas pessoas
 *        ficaram com um link e a equipe com outro).
 * POST { acao: 'faltou', id, desfazer? } → marca (ou desmarca) que a pessoa não compareceu. Não manda mensagem.
 *
 * Quem reserva é a função `agenda_reservar` do banco (trava por horário e por telefone, mexe nas duas agendas juntas).
 * Bloquear, confirmar e cancelar ficam no Admin › Equipe › Agenda.
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { getUser, getUserRoleById } from './_auth.js';
import { salaPendente } from './_wa-agenda.js';
import { criarSalaMeet } from './_meet.js';
import { cancelarEventoAgenda, criarEventoAgenda } from './_gcal.js';
import { acharConversa, janelaAberta, respondeuAoPedido, TIPO_AGENDA } from './_wa-agenda.js';
import { enviarTextoOficial } from './_whatsapp-envio.js';
import { conversaDoTelefone } from './_reuniao-aprendizado.js';
import { erroTelefone, normalizarTelefoneBR, formatarTelefone } from './_telefone.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const PAPEIS = ['admin', 'analista', 'consultor'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const RESULTADOS = ['compareceu', 'faltou', 'remarcar', 'fechou'];
const RECUSAS = {
  indisponivel: 'Esse horário não está mais livre. Escolha outro.',
  telefone_invalido: 'Telefone inválido: informe DDD e número.',
};

async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method, headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

/** Linha da agenda + sala + transcrição → o que a tela mostra. Pura. */
export function montarHorario(a, { sala = null, transcricao = null, ocupadoPorAnalista = false, chamadoId = null, ultimaMsg = null, oculta = false } = {}) {
  const reservado = !!a.reservado_em;
  const situacao = reservado ? (a.falta_em ? 'faltou' : a.estado || 'reservada') : ocupadoPorAnalista ? 'analista' : a.ativo ? 'livre' : 'bloqueado';
  const base = { id: a.id, inicio: a.inicio, duracao_min: a.duracao_min, situacao };
  if (oculta) return { ...base, situacao: 'ocupado' };
  if (!reservado) return base;
  return {
    ...base, resultado: a.resultado || (a.falta_em ? 'faltou' : null), nome: a.nome, telefone: a.telefone, email: a.email, resumo: a.resumo, origem: a.origem, expira_em: a.expira_em || null,
    meet_url: a.meet_url, sala_propria: !!a.meet_space, sala_pendente: !!a.reservado_em && salaPendente(a), chamado_id: chamadoId,
    presenca: a.presenca_em ? 'confirmou' : a.confirmar_status !== 'enviado' ? null : respondeuAoPedido(a, ultimaMsg) ? 'respondeu' : 'sem_resposta',
    transcricao: transcricao ? transcricao.analise_status : sala?.status === 'sem_transcricao' ? 'sem_transcricao' : a.meet_space ? 'aguardando' : 'sem_sala',
    motivo: transcricao?.analise_erro || (sala?.status === 'sem_transcricao' ? sala.ultimo_erro : null),
    analise: transcricao?.analise || null,
  };
}

/** Reservas que o consultor NÃO vê (28/12, dono): quem não é ligado ao curso. Admin e analista veem tudo. Falha de leitura LANÇA. */
async function idsVisiveis(papel) {
  return papel === 'consultor' ? new Set((await sb('POST', 'rpc/agenda_ids_do_consultor', {})).map(Number)) : null;
}

async function listar(papel) {
  const visiveis = await idsVisiveis(papel);
  const de = encodeURIComponent(new Date(Date.now() - 14 * 86400e3).toISOString());
  const ate = encodeURIComponent(new Date(Date.now() + 22 * 86400e3).toISOString());
  const [agenda, slots, quentes] = await Promise.all([
    sb('GET', `agenda_avaliacao?inicio=gte.${de}&inicio=lte.${ate}&select=*&order=inicio.asc&limit=500`),
    sb('GET', `slots_reuniao?data_hora=gte.${de}&data_hora=lte.${ate}&reservado_por=not.is.null&select=data_hora&limit=500`),
    sb('POST', 'rpc/reunioes_leads_quentes_de', { p_consultor: papel === 'consultor' }), // consultor: só ligados ao curso (28/12, dono)
  ]);
  const oculta = (a) => !!a.reservado_em && !!visiveis && !visiveis.has(Number(a.id));
  const reservadas = agenda.filter((a) => a.reservado_em && !oculta(a));
  const espacos = reservadas.map((a) => a.meet_space).filter(Boolean).map((s) => `"${s}"`).join(',');
  const [salas, transcricoes, conversas] = await Promise.all([
    espacos ? sb('GET', `meet_salas?space_name=in.(${encodeURIComponent(espacos)})&select=space_name,status,ultimo_erro`) : [],
    espacos ? sb('GET', `transcricoes_reuniao?meet_space=in.(${encodeURIComponent(espacos)})&select=meet_space,analise_status,analise_erro,analise`) : [],
    Promise.all(reservadas.map((a) => conversaDoTelefone(sb, a.telefone))),
  ]);
  const chamadoDe = new Map(reservadas.map((a, i) => [a.id, conversas[i]?.chamado_id || null]));
  const falouEm = new Map(reservadas.map((a, i) => [a.id, conversas[i]?.ultima_msg_deles_em || null]));
  const doAnalista = new Set(slots.map((s) => Date.parse(s.data_hora)));
  return {
    horarios: agenda.map((a) => montarHorario(a, {
      sala: salas.find((s) => s.space_name === a.meet_space), transcricao: transcricoes.find((t) => t.meet_space === a.meet_space),
      ocupadoPorAnalista: doAnalista.has(Date.parse(a.inicio)), chamadoId: chamadoDe.get(a.id), ultimaMsg: falouEm.get(a.id), oculta: oculta(a),
    })),
    quentes: quentes.map((q) => ({ nome: q.nome, telefone: q.telefone, chamado_id: q.chamado_id, temperatura: q.temperatura, ultima_msg_em: q.ultima_msg_em })),
  };
}

export const textoLinkNovo = (link) => `O link da sua reunião mudou. Use este: ${link}\n\nDesconsidere o anterior.`;
/** Dá para trocar a sala? 'livre' = ela não recebeu o link antigo · 'avisar' = recebeu e o WhatsApp aceita mensagem agora · 'travar' = recebeu e não há como avisar. Puro. */
export function planoDaTroca({ recebeu, conv }, agoraMs = Date.now()) {
  if (!recebeu) return 'livre';
  return conv?.canal === 'oficial' && !conv.optout_em && janelaAberta(conv, agoraMs + 2 * 60e3) ? 'avisar' : 'travar';
}
/** Ela já recebeu este link? Falha de leitura LANÇA: sem saber, não se troca. */
async function situacaoDaTroca(reserva) {
  const conv = await acharConversa(sb, reserva.telefone);
  const enviadas = conv ? (await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(conv.telefone)}&direcao=eq.enviada&criado_em=gte.${encodeURIComponent(reserva.reservado_em)}&select=texto&order=criado_em.desc&limit=200`)) || [] : [];
  // Sem conversa, quem marcou pelo site ou tem e-mail recebeu o link por lá.
  const recebeu = !!reserva.meet_url && (enviadas.some((m) => String(m.texto || '').includes(reserva.meet_url)) || reserva.origem === 'site');
  return { conv, plano: planoDaTroca({ recebeu, conv }) };
}
/** Manda o link novo e registra na conversa. Devolve o aviso da tela. Nunca lança: a sala já foi trocada. */
async function avisarLinkNovo(conv, link) {
  const texto = textoLinkNovo(link);
  let wamid;
  try { wamid = await enviarTextoOficial(conv.telefone, texto); } catch (e) {
    console.error('[agenda-reunioes] link novo não enviado:', e?.message || e);
    return 'ATENÇÃO: a sala mudou e a mensagem com o link novo NÃO saiu. Envie o link à pessoa agora.';
  }
  await sb('POST', 'wa_mensagens?on_conflict=wamid', { wamid, telefone: conv.telefone, canal: 'oficial', direcao: 'enviada', autor: 'ia', tipo: TIPO_AGENDA, texto, ocorrido_em: new Date().toISOString() }, 'resolution=ignore-duplicates,return=minimal')
    .catch((e) => console.error('[agenda-reunioes] link novo saiu e não foi registrado:', e?.message || e));
  return 'Sala criada. O link novo foi enviado à pessoa pelo WhatsApp.';
}

/** Sala própria + convite na agenda Google. A reserva já existe: falha aqui não a derruba, volta como aviso. */
async function darSala(reserva) {
  const gm = await criarSalaMeet({ titulo: `Avaliação individual: ${reserva.nome || 'lead'}`, inicioISO: reserva.inicio, origem: 'avaliacao', refId: reserva.id });
  if (!gm.sala) return { aviso: `A sala com transcrição não foi criada (${gm.motivo}). ${salaPendente(reserva) ? 'O sistema tenta de novo a cada 5 minutos; não envie o link ainda.' : 'Vale o link fixo do horário, sem transcrição.'}`, pendente: salaPendente(reserva) };
  // Só grava se a reserva ainda é a mesma e ninguém criou outra sala no mesmo instante.
  const ok = await sb('PATCH', `agenda_avaliacao?id=eq.${reserva.id}&meet_space=is.null&reservado_em=eq.${encodeURIComponent(reserva.reservado_em)}&select=id`,
    { meet_url: gm.sala.uri, meet_space: gm.sala.space }, 'return=representation');
  if (!ok?.length) return { conflito: true };
  const ev = await criarEventoAgenda({
    titulo: `Avaliação individual BidPro: ${reserva.nome || 'lead'}`,
    descricao: `WhatsApp: ${formatarTelefone(normalizarTelefoneBR(reserva.telefone))}${reserva.resumo ? `\n\nSobre o caso:\n${reserva.resumo}` : ''}\n\nSala (com transcrição): ${gm.sala.uri}`,
    local: gm.sala.uri, inicioISO: reserva.inicio, duracaoMin: reserva.duracao_min || 60, convidados: reserva.email ? [{ email: reserva.email, nome: reserva.nome }] : [],
  }).catch((e) => { console.error('[agenda-reunioes] evento na agenda:', e?.message || e); return null; });
  const evId = ev?.eventId || ev?.id;
  // Sala trocada: o evento antigo leva o link velho e sai da agenda (28/12, Cristiano e Elza ficaram com dois). Sem evento novo, completarEventos cria depois.
  const antigo = reserva.gcal_evento_id;
  if (evId || antigo) await sb('PATCH', `agenda_avaliacao?id=eq.${reserva.id}`, { gcal_evento_id: evId || null }, 'return=minimal').catch((e) => console.error('[agenda-reunioes] evento não anotado:', e?.message || e));
  if (antigo && antigo !== evId) await cancelarEventoAgenda(antigo).catch((e) => console.error('[agenda-reunioes] evento antigo não saiu da agenda:', e?.message || e));
  return { meet_url: gm.sala.uri, aviso: gm.sala.transcricaoAuto ? null : 'O Google criou a sala sem ligar a transcrição sozinha: ligue em Atividades › Transcrição ao entrar.' };
}

async function marcar(b, res, papel) {
  const inicio = Date.parse(b.inicio);
  if (!Number.isFinite(inicio)) return res.status(400).json({ error: 'Escolha um horário.' });
  let telefone = String(b.telefone || '').replace(/\D/g, '');
  if (UUID.test(String(b.chamado_id || ''))) {
    const [c] = (await sb('GET', `wa_conversas?chamado_id=eq.${b.chamado_id}&select=telefone&limit=1`)) || [];
    if (c?.telefone) telefone = c.telefone;
  }
  const erroTel = !telefone ? 'Informe o WhatsApp da pessoa.' : erroTelefone(normalizarTelefoneBR(telefone));
  const nome = String(b.nome || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const email = (String(b.email || '').trim() || (EMAIL_OK.test(nome) ? nome : '')).toLowerCase(); // e-mail digitado no lugar do nome também vale
  const erro = erroTel || (nome.length < 2 ? 'Informe o nome da pessoa.' : email && !EMAIL_OK.test(email) ? 'E-mail inválido.' : null);
  if (erro) return res.status(400).json({ error: erro });
  const r = await sb('POST', 'rpc/agenda_reservar', {
    p_inicio: new Date(inicio).toISOString(), p_telefone: normalizarTelefoneBR(telefone), p_nome: nome, p_origem: 'atendimento', p_confirmada: true,
    p_email: email || null, p_resumo: String(b.assunto || '').trim().slice(0, 1000) || null, p_antecedencia_min: 0,
  });
  if (!r?.ok) {
    const quando = r?.reserva?.inicio && new Date(r.reserva.inicio).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
    return res.status(409).json({ error: r?.motivo === 'ja_tem' ? `Esta pessoa já tem reunião marcada para ${quando}.` : RECUSAS[r?.motivo] || 'Não foi possível marcar agora.' });
  }
  if (r.ja_era) return res.status(200).json({ ok: true, ja_era: true, id: r.reserva.id, meet_url: r.reserva.meet_url });
  const sala = await darSala(r.reserva);
  const visiveis = await idsVisiveis(papel).catch((e) => { console.error('[agenda-reunioes] visibilidade:', e?.message || e); return null; });
  const some = visiveis && !visiveis.has(Number(r.reserva.id)) ? 'Esta pessoa não é ligada ao curso: a reunião fica na agenda do Tarcísio e aparece para você só como horário ocupado.' : null;
  return res.status(200).json({ ok: true, id: r.reserva.id, meet_url: sala.meet_url || (sala.pendente ? null : r.reserva.meet_url), aviso: [sala.aviso, some].filter(Boolean).join(' ') || null });
}

export default async function handler(req, res) {
  if (!SB || !SVC) return res.status(500).json({ error: 'Supabase não configurado' });
  res.setHeader('Cache-Control', 'no-store');
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Não autenticado' });
  try {
    const papel = await getUserRoleById(user.id);
    if (!PAPEIS.includes(papel)) return res.status(403).json({ error: 'Só a equipe de atendimento' });
    if (req.method === 'GET') return res.status(200).json(await listar(papel));
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    if (b.acao === 'marcar') return await marcar(b, res, papel);
    if (b.acao === 'resultado' || b.acao === 'faltou') {
      // `faltou` = aba aberta com a tela antiga.
      const resultado = b.acao === 'faltou' ? (b.desfazer ? null : 'faltou') : b.resultado ?? null;
      if (resultado && !RESULTADOS.includes(resultado)) return res.status(400).json({ error: 'Resultado inválido.' });
      const [reserva] = Number.isInteger(b.id) ? (await sb('GET', `agenda_avaliacao?id=eq.${b.id}&reservado_em=not.is.null&select=id,inicio,reservado_em`)) || [] : [];
      const visiveis = reserva && await idsVisiveis(papel);
      if (!reserva || Date.parse(reserva.inicio) > Date.now() || (visiveis && !visiveis.has(Number(reserva.id)))) return res.status(404).json({ error: 'Reunião não encontrada ou ainda não começou.' });
      const ok = await sb('PATCH', `agenda_avaliacao?id=eq.${reserva.id}&reservado_em=eq.${encodeURIComponent(reserva.reservado_em)}&select=id`, { resultado, resultado_em: resultado ? new Date().toISOString() : null, falta_em: resultado === 'faltou' ? new Date().toISOString() : null }, 'return=representation');
      if (!ok?.length) return res.status(409).json({ error: 'A reserva mudou agora mesmo. Atualize a agenda.' });
      return res.status(200).json({ ok: true });
    }
    if (b.acao === 'criar_sala') {
      const [reserva] = Number.isInteger(b.id) ? (await sb('GET', `agenda_avaliacao?id=eq.${b.id}&reservado_em=not.is.null&select=*`)) || [] : [];
      if (!reserva || Date.parse(reserva.inicio) < Date.now() - 3600e3) return res.status(404).json({ error: 'Reunião não encontrada ou já passou.' });
      const visiveis = await idsVisiveis(papel);
      if (visiveis && !visiveis.has(Number(reserva.id))) return res.status(404).json({ error: 'Reunião não encontrada ou já passou.' });
      if (reserva.meet_space) return res.status(200).json({ ok: true, meet_url: reserva.meet_url });
      const { conv, plano } = await situacaoDaTroca(reserva);
      if (plano === 'travar') return res.status(409).json({ error: 'A sala não foi trocada: a pessoa já recebeu o link atual e o WhatsApp não aceita mensagem para ela agora. Use a sala atual.' });
      const sala = await darSala(reserva);
      if (sala.conflito) return res.status(409).json({ error: 'A reserva mudou agora mesmo. Atualize a agenda.' });
      if (!sala.meet_url) return res.status(502).json({ error: sala.aviso });
      const enviado = plano === 'avisar' ? await avisarLinkNovo(conv, sala.meet_url) : null;
      return res.status(200).json({ ok: true, ...sala, aviso: [enviado, sala.aviso].filter(Boolean).join(' ') || null });
    }
    return res.status(400).json({ error: 'Ação desconhecida' });
  } catch (e) {
    console.error('[agenda-reunioes]', e?.message || e);
    return res.status(502).json({ error: 'Não consegui ler ou gravar a agenda agora. Tente de novo.' });
  }
}
