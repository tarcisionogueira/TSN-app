/**
 * POST /api/homio-lembrete-ativacao — lembrete de ativação aos inscritos da palestra PPA7D (11/12, dono: "sim, mande").
 * CRON_SECRET. Das 53 inscrições do lançamento de 08–11/12, só 4 ativaram a conta pelo e-mail: sem a senha
 * definida, a pessoa nunca entra no BidPro. Este lembrete reenvia O MESMO link de ativação (vale 30 dias, derivado
 * do id do lead) com a palestra de terça como motivo para agir agora.
 *
 * Público: homio_leads da campanha `lancamento`, conta criada, não ativada, link válido, recebidos desde `?desde=`
 * (padrão 2026-12-08), que ainda não receberam este lembrete (emails_log tipo `homio_ativacao_lembrete`).
 * Seco por padrão (contagem); `?enviar=1` manda. Uma pessoa por vez, 150 ms entre envios (limite do Resend: 10/s).
 */
export const config = { runtime: 'nodejs', maxDuration: 120 };

import { isCronAuthorized } from './_auth.js';
import { sb, linkAtivacao } from './_homio-io.js';
import { enviarEmail } from './_email.js';
import { lancamentoAtual } from './_lancamento.js';

const TIPO = 'homio_ativacao_lembrete';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function montarLembreteAtivacao({ nome, link, ev }) {
  // Data e título vêm da fonte única (api/_lancamento.js) — 12/12.
  const titulo = ev?.titulo || 'Como ficar pronto para arrematar em 7 dias';
  const ate = ev ? `Até ${ev.diaSemana.replace('-feira', '')}!` : 'Até a palestra!';
  const p1 = String(nome || '').trim().split(/\s+/)[0] || '';
  const n = /^[\p{L}'-]{2,30}$/u.test(p1) ? p1.charAt(0).toUpperCase() + p1.slice(1).toLowerCase() : '';
  const saudacao = n ? `Olá, ${n}, tudo bem?` : 'Olá, tudo bem?';
  const assunto = n ? `${n}, falta só um passo para a palestra${ev ? ` de ${ev.dia}` : ''}` : `Falta só um passo para a palestra${ev ? ` de ${ev.dia}` : ''}`;
  const paragrafos = [
    `Sua inscrição na palestra "${titulo}" está confirmada${ev ? `: ${ev.extenso}` : ''}.`,
    'Junto com ela, você ganhou uma conta gratuita no BidPro, mas ela ainda não foi ativada. Ativar leva um minuto: é só criar a sua senha pelo botão abaixo.',
    'Com a conta ativa, você chega na palestra já com a plataforma aberta e acompanha na prática os leilões e as análises que vou mostrar.',
  ];
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#0f172a;font-size:14px;line-height:1.7">
    <p>${esc(saudacao)}</p>
    ${paragrafos.slice(0, 2).map((p) => `<p>${esc(p)}</p>`).join('')}
    <p style="margin:22px 0"><a href="${esc(link)}" style="background:#1d4ed8;color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:700">Ativar minha conta</a></p>
    <p>${esc(paragrafos[2])}</p>
    <p>${esc(ate)}</p>
    <p>Tarcísio Nogueira<br>BidPro Brasil</p>
  </div>`;
  const text = [saudacao, paragrafos[0], paragrafos[1], link, paragrafos[2], ate, 'Tarcísio Nogueira\nBidPro Brasil'].join('\n\n');
  return { assunto, html, text };
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) return res.status(401).json({ error: 'Não autorizado' });
  const enviar = req.query?.enviar === '1';
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query?.desde || '')) ? req.query.desde : '2026-12-08';

  // Atualiza antes quem já definiu a senha (o cron faz a cada 10 min; aqui evita lembrar quem acabou de ativar).
  await sb('rpc/homio_leads_marcar_ativados', { method: 'POST', body: '{}' }).catch((e) => console.warn('[lembrete-ativacao] marcar_ativados:', e?.message));

  // Lançamento vigente (12/12): campanha e data saem da fonte única; sem lançamento no ar, não há o que lembrar.
  const ev = await lancamentoAtual().catch((e) => { console.warn('[lembrete-ativacao] lançamento ilegível:', e?.message); return undefined; });
  if (ev === undefined) return res.status(502).json({ error: 'lançamentos ilegíveis' });
  if (!ev) return res.status(409).json({ error: 'nenhum lançamento no ar (Admin › Lançamentos)' });
  const r = await sb(`homio_leads?campanha=eq.${encodeURIComponent(ev.campanha)}&situacao=eq.conta_criada&ativado_em=is.null&recebido_em=gte.${desde}T03:00:00Z&token_expira_em=gt.${encodeURIComponent(new Date().toISOString())}&select=*&order=recebido_em.asc&limit=500`);
  if (!r.ok) return res.status(502).json({ error: `leads ilegíveis HTTP ${r.status}` });
  const leads = await r.json();
  const ja = await sb(`emails_log?tipo=eq.${TIPO}&enviado_em=gte.${desde}T03:00:00Z&select=user_id&limit=5000`);
  if (!ja.ok) return res.status(502).json({ error: `log ilegível HTTP ${ja.status}` });
  const jaRecebeu = new Set((await ja.json()).map((x) => x.user_id));
  const alvo = leads.filter((l) => l.user_id && !jaRecebeu.has(l.user_id));

  if (!enviar) {
    const ex = alvo[0] ? montarLembreteAtivacao({ nome: alvo[0].nome, link: '(link de ativação)', ev }) : null;
    return res.status(200).json({ ok: true, seco: true, desde, total: alvo.length, exemplo: ex ? { assunto: ex.assunto, texto: ex.text } : null });
  }

  const out = { enviados: 0, falhas: [], sem_link: 0 };
  for (const lead of alvo) {
    const link = linkAtivacao(lead);
    if (!link) { out.sem_link++; continue; }
    const m = montarLembreteAtivacao({ nome: lead.nome, link, ev });
    const e = await enviarEmail({ to: lead.email, subject: m.assunto, html: m.html, text: m.text, meta: { userId: lead.user_id, tipo: TIPO } })
      .catch((err) => ({ ok: false, error: String(err?.message || err) }));
    if (e?.ok) out.enviados++; else out.falhas.push(String(e?.error || (e?.enfileirado ? 'enfileirado' : 'falha')).slice(0, 120));
    await new Promise((ok) => setTimeout(ok, 150));
  }
  console.log('[lembrete-ativacao]', JSON.stringify({ ...out, falhas: out.falhas.length }));
  return res.status(200).json({ ok: out.falhas.length === 0, total: alvo.length, ...out });
}
