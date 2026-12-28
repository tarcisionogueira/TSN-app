/**
 * /api/agenda-avaliacao — avaliação individual de Assessoria (16/12, dono: "agenda com 4 horários por dia, das 9 às 11h e
 * das 14 às 16h, para quem quiser uma avaliação individual sobre o caso dele").
 *
 * GET  → horários livres de agora em diante (só início e duração; nunca quem marcou nem o link da sala).
 * POST → { id, nome, telefone, email, cidade, objetivo, momento, reserva, resumo }. 27/12 (dono): só reserva para quem tem o perfil da
 *        Assessoria (a mesma régua do WhatsApp, api/_wa-qualificacao.js); fora dele responde { foraDoPerfil, motivo, sugestao }. Reserva o horário, já confirmado (a pessoa preencheu o formulário), pela função
 *        `agenda_reservar` do banco (23/12), a mesma da IA do WhatsApp: um horário para uma pessoa, uma reunião futura por telefone.
 * Quem marcou recebe o link do Meet por e-mail; o dono recebe o aviso no e-mail do BidPro.
 * `agenda_avaliacao` tem RLS sem política: só esta rota (service key) lê e grava.
 */
export const config = { runtime: 'nodejs' };

import { checkRateLimit, getIP } from './_rate-limit.js';
import { enviarEmail } from './_email.js';
import { avisarNoCelular, equipeDaReuniao } from './_push-equipe.js';
import { criarSalaMeet } from './_meet.js';
import { criarEventoAgenda } from './_gcal.js';
import { avisoPrazo, salaPendente } from './_wa-agenda.js';
import { decidirPeloFormulario } from './_wa-qualificacao.js';
import { erroNomeCadastro, normalizarNome } from './_nome.js';
import { erroTelefone, normalizarTelefoneBR, formatarTelefone } from './_telefone.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const AVISO_DONO = 'tarcisio@bidprobrasil.com.br';
const REMETENTE = 'Tarcísio Nogueira | BidPro Brasil <tarcisio@bidprobrasil.com.br>';

async function sb(method, path, body) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`supabase ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function quandoExtenso(iso) {
  const f = (o) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', ...o }).format(new Date(iso));
  return `${f({ weekday: 'long' })}, ${f({ day: '2-digit', month: '2-digit' })}, às ${f({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).replace(':00', 'h').replace(':', 'h')}`;
}
const EMAIL_OK = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default async function handler(req, res) {
  if (!SUPABASE_URL || !SERVICE_KEY) return res.status(503).json({ error: 'Agenda indisponível no momento.' });
  try {
    if (req.method === 'GET') {
      const rows = await sb('POST', 'rpc/agenda_livres', {}); // com 1 h de antecedência, sem bloqueados nem ocupados
      res.setHeader('Cache-Control', 'no-store');
      return res.status(200).json({ horarios: rows });
    }
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido.' });

    const rl = await checkRateLimit(`agenda:${getIP(req)}`, 6, 600_000);
    if (!rl.ok) return res.status(429).json({ error: 'Muitas tentativas. Espere alguns minutos e tente de novo.' });
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const id = Number(b.id);
    const nome = normalizarNome(b.nome);
    const email = String(b.email || '').trim().toLowerCase();
    const erro = !Number.isInteger(id) || id <= 0 ? 'Escolha um horário.'
      : erroNomeCadastro(nome) || erroTelefone(b.telefone) || (!EMAIL_OK.test(email) ? 'Digite um e-mail válido.' : null);
    if (erro) return res.status(400).json({ error: erro });
    const telefone = normalizarTelefoneBR(b.telefone);
    const caso = decidirPeloFormulario(b);
    if (caso.erro) return res.status(400).json({ error: caso.erro });
    if (!caso.apta) return res.status(200).json({ ok: false, foraDoPerfil: true, motivo: caso.motivo, sugestao: caso.sugestao });
    const resumo = caso.resumo;

    const OCUPADO = 'Esse horário acabou de ser reservado. Escolha outro.';
    const [escolhido] = await sb('GET', `agenda_avaliacao?id=eq.${id}&select=inicio`);
    if (!escolhido) return res.status(409).json({ error: OCUPADO });
    const r = await sb('POST', 'rpc/agenda_reservar', {
      p_inicio: escolhido.inicio, p_telefone: telefone, p_nome: nome, p_origem: String(b.origem || 'site').slice(0, 60), p_confirmada: true, p_email: email, p_resumo: resumo || null,
    });
    // Página aberta: quem digita o telefone de outra pessoa não fica sabendo o horário nem recebe a sala dela.
    if (r?.motivo === 'ja_tem' || r?.ja_era) return res.status(409).json({ error: 'Este WhatsApp já tem uma reunião marcada. Para trocar o horário ou receber o link, chame a gente no WhatsApp.' });
    if (!r?.ok) return res.status(409).json({ error: OCUPADO });
    const slot = r.reserva;

    const quando = quandoExtenso(slot.inicio);
    const primeiro = nome.split(' ')[0];

    // Sala própria no Google Meet, com transcrição (16/12, dono). Se o Google não estiver conectado ou recusar,
    // fica o link fixo do horário (sem transcrição) — a reserva já está feita e não pode cair por isso.
    const gm = await criarSalaMeet({ titulo: `Avaliação individual: ${nome}`, inicioISO: slot.inicio, origem: 'avaliacao', refId: slot.id });
    if (gm.sala) {
      slot.meet_url = gm.sala.uri;
      await sb('PATCH', `agenda_avaliacao?id=eq.${slot.id}&select=id`, { meet_url: gm.sala.uri, meet_space: gm.sala.space })
        .catch((e) => console.error('[agenda-avaliacao] sala nova não gravada na reserva (o e-mail leva a certa):', e?.message || e));
      // Convite na agenda do dono, com o cliente convidado (lembrete do próprio Google). Best-effort.
      const ev = await criarEventoAgenda({
        titulo: `Avaliação individual BidPro: ${nome}`,
        descricao: `WhatsApp: ${formatarTelefone(telefone)}\nE-mail: ${email}${resumo ? `\n\nSobre o caso:\n${resumo}` : ''}\n\nSala (com transcrição): ${gm.sala.uri}`,
        local: gm.sala.uri, inicioISO: slot.inicio, duracaoMin: 60, convidados: [{ email, nome }],
      }).catch((e) => console.error('[agenda-avaliacao] evento na agenda:', e?.message || e));
      // Com o id, remarcar ou cancelar pelo WhatsApp tira o evento da agenda.
      if (ev?.eventId) await sb('PATCH', `agenda_avaliacao?id=eq.${slot.id}&select=id`, { gcal_evento_id: ev.eventId })
        .catch((e) => console.error('[agenda-avaliacao] id do evento não gravado:', e?.message || e));
    } else console.warn('[agenda-avaliacao] sem Google Meet, link fixo do horário:', gm.motivo);
    // Sem a sala, o link fixo (sem transcrição) não é entregue: garantirSalas cria a certa e o link vai antes da reunião (28/12, dono).
    const prazo = avisoPrazo(slot) ? 'Um dia antes, pedimos a sua confirmação pelo WhatsApp. Sem ela até as 20h da véspera, a reunião é cancelada.' : '';
    const semSala = !gm.sala && salaPendente(slot);
    const avisos = await Promise.allSettled([
      enviarEmail({
        from: REMETENTE, to: email, replyTo: AVISO_DONO,
        subject: `Avaliação individual confirmada: ${quando}`,
        html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#0f172a;font-size:14px;line-height:1.7">
          <p>Olá, ${esc(primeiro)}!</p>
          <p>Sua avaliação individual está confirmada para <strong>${esc(quando)}</strong> (horário de Brasília), com duração de até 1 hora.</p>
          <p>Vamos conversar sobre o seu caso: o que você procura, quanto pretende investir e como a Assessoria pode acompanhar a sua compra.</p>
          <p>${semSala ? 'O link para entrar, pelo Google Meet, chega antes da reunião.' : `No horário, é só entrar por este link do Google Meet:<br><a href="${esc(slot.meet_url)}">${esc(slot.meet_url)}</a>`}</p>
          <p>A conversa é transcrita para registro do seu caso e para melhorarmos o nosso atendimento.</p>
          ${prazo && `<p>${prazo}</p>`}
          <p>Se não puder comparecer, responda este e-mail avisando que remarcamos.</p>
          <p>Até lá!</p>
          <p>Tarcísio Nogueira<br>BidPro Brasil</p></div>`,
        text: `Olá, ${primeiro}!\n\nSua avaliação individual está confirmada para ${quando} (horário de Brasília), com duração de até 1 hora.\n\nVamos conversar sobre o seu caso: o que você procura, quanto pretende investir e como a Assessoria pode acompanhar a sua compra.\n\n${semSala ? 'O link para entrar, pelo Google Meet, chega antes da reunião.' : `No horário, é só entrar por este link do Google Meet:\n${slot.meet_url}`}\n\nA conversa é transcrita para registro do seu caso e para melhorarmos o nosso atendimento.\n\n${prazo && `${prazo}\n\n`}Se não puder comparecer, responda este e-mail avisando que remarcamos.\n\nAté lá!\n\nTarcísio Nogueira\nBidPro Brasil`,
        meta: { tipo: 'agenda_avaliacao' }, idempotencyKey: `agenda-cliente-${slot.id}`,
      }),
      enviarEmail({
        from: REMETENTE, to: AVISO_DONO, replyTo: email,
        subject: `Nova avaliação individual: ${nome}, ${quando}`,
        html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.7"><p><strong>${esc(nome)}</strong> marcou a avaliação individual para <strong>${esc(quando)}</strong>.</p>
          <p>WhatsApp: ${esc(formatarTelefone(telefone))}<br>E-mail: ${esc(email)}</p>${resumo ? `<p>Sobre o caso:<br>${esc(resumo).replace(/\n/g, '<br>')}</p>` : ''}
          <p>${semSala ? 'A sala com transcrição ainda não foi criada: o sistema tenta de novo a cada 5 minutos.' : `Sala: <a href="${esc(slot.meet_url)}">${esc(slot.meet_url)}</a>`}</p></div>`,
        text: `${nome} marcou a avaliação individual para ${quando}.\n\nWhatsApp: ${formatarTelefone(telefone)}\nE-mail: ${email}\n${resumo ? `\nSobre o caso:\n${resumo}\n` : ''}\n${semSala ? 'A sala com transcrição ainda não foi criada: o sistema tenta de novo a cada 5 minutos.' : `Sala: ${slot.meet_url}`}`,
        meta: { tipo: 'agenda_avaliacao' }, idempotencyKey: `agenda-dono-${slot.id}`,
      }),
      // Aviso no app: admins; o Romualdo, só se a pessoa for ligada ao curso (dono, 28/12). Nunca lança.
      (async () => {
        const ra = await fetch(`${SUPABASE_URL}/rest/v1/perfis?role=eq.admin&select=id`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } })
          .catch((e) => { console.error('[agenda-avaliacao] admins ilegíveis:', e?.message || e); return null; });
        if (ra && !ra.ok) console.error('[agenda-avaliacao] admins ilegíveis:', ra.status);
        const admins = ra?.ok ? (await ra.json()).map((x) => x.id) : [];
        const r = await avisarNoCelular(await equipeDaReuniao(admins, slot), {
          title: 'Nova avaliação individual', body: `${nome} marcou para ${quando}.`, url: '/atendimento/#/atendimento', tag: `agenda-${slot.id}`,
        });
        if (!r.enviados) console.error('[agenda-avaliacao] aviso no app não saiu:', r.motivo);
        return { ok: true };
      })(),
    ]);
    // enviarEmail devolve { ok: false, error } em vez de lançar (orçamento, supressão): "não lançou" não é "saiu".
    const saiu = avisos.slice(0, 2).map((a, i) => {
      const ok = a.status === 'fulfilled' && a.value?.ok !== false;
      if (!ok) console.error('[agenda-avaliacao] e-mail', i ? 'do dono' : 'do cliente', 'não saiu:', a.reason?.message || a.value?.error || a.reason);
      return ok;
    });
    // O link volta na resposta também: a tela mostra a sala mesmo se o e-mail não sair.
    return res.status(200).json({ ok: true, quando, meet: semSala ? null : slot.meet_url, emailEnviado: saiu[0], prazo: prazo || null });
  } catch (e) {
    console.error('[agenda-avaliacao] falhou:', e?.message || e);
    return res.status(500).json({ error: 'Não foi possível concluir agora. Tente de novo em instantes.' });
  }
}
