/**
 * POST /api/campanha-ppa7d-enfileirar — convite da palestra "Como ficar pronto para arrematar em 7 dias" (15/12, 20h).
 * CRON_SECRET. Pedido do dono em 11/12, depois de assinar o Resend Pro: "pode mandar".
 *
 * Não envia nada: põe um e-mail por pessoa em `emails_fila`, com `prioridade` = pontuação de temperatura, e a drenagem
 * (drenar-fila-emails-cron) manda do mais quente ao mais frio, à frente das divulgações represadas.
 * Público e idempotência ficam no banco (`campanha_publico_quente_frio`): rodar de novo só pega quem ainda não tem o
 * convite na fila nem no log. `?seco=1` devolve só a contagem e um exemplo, sem gravar.
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { isCronAuthorized } from './_auth.js';
import { assinarUnsub } from './cancelar-alertas.js';
import { lancamentoAtual } from './_lancamento.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const BASE = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
export const TIPO = 'campanha_ppa7d';
const WA = 'https://wa.me/551151044959?text=' + encodeURIComponent('Oi! Quero participar da palestra Como ficar pronto para arrematar em 7 dias.');
// 29/12: só com o botão do WhatsApp, o convite de 11/12 teve 128 aberturas e 2 cliques. A página é o caminho principal.
const LP = 'https://lucreantesdearrematar.com.br/ppa7d?utm_source=email&utm_medium=convite&utm_campaign=ppa7d';

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function primeiroNome(nome) {
  const p = String(nome || '').trim().split(/\s+/)[0] || '';
  if (!/^[\p{L}'-]{2,30}$/u.test(p)) return '';
  return p.charAt(0).toUpperCase() + p.slice(1).toLowerCase();
}

// Data, dia e hora vêm do lançamento vigente (api/_lancamento.js, 12/12): o mesmo convite serve ao próximo lançamento.
const curtoDia = (ev) => ev.diaSemana.replace('-feira', '');
// Cada lançamento tem o seu tipo de e-mail (a deduplicação é por tipo): o de 15/12 mantém o nome original.
export const tipoConvite = (ev) => (ev.campanha === 'lancamento' ? TIPO : `convite_${ev.campanha}`);
export function montarConvite({ nome, unsubUrl, ev }) {
  const n = primeiroNome(nome);
  const quando = `${curtoDia(ev)} às ${ev.hora}`;
  const assunto = n ? `${n}, ${quando} vou mostrar como ficar pronto para arrematar em 7 dias`
    : `${quando.charAt(0).toUpperCase()}${quando.slice(1)} vou mostrar como ficar pronto para arrematar em 7 dias`;
  const saudacao = n ? `Olá, ${n}, tudo bem?` : 'Olá, tudo bem?';
  const p = (t) => `<p style="margin:0 0 16px;">${t}</p>`;
  const html = `<!DOCTYPE html><html lang="pt-BR"><body style="margin:0;background:#ffffff;">
<span style="display:none;max-height:0;overflow:hidden;">Palestra online e gratuita. A inscrição leva um minuto.</span>
<div style="max-width:560px;margin:0 auto;padding:24px 20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1e293b;">
${p(esc(saudacao))}
${p('Você se cadastrou no BidPro para acompanhar leilões de imóveis. Muita gente para nesse ponto: vê o desconto, fica com medo de errar e deixa a oportunidade passar.')}
${p(`Na próxima <strong>${ev.extenso}</strong>, faço uma palestra online e gratuita para resolver isso: <strong>como ficar pronto para arrematar em 7 dias</strong>.`)}
<p style="margin:0 0 6px;">Vou mostrar:</p>
<ul style="margin:0 0 16px;padding-left:20px;">
<li>o que realmente importa antes de dar o primeiro lance;</li>
<li>as três análises que separam uma oportunidade de uma armadilha;</li>
<li>como definir o seu lance máximo sem comprometer o lucro;</li>
<li>como usar a inteligência artificial para analisar mais imóveis em menos tempo.</li>
</ul>
${p('É um encontro para entender como os leilões funcionam e conhecer a nossa operação. Não precisa ter experiência nem comprar nada.')}
<p style="margin:8px 0 12px;"><a href="${LP}" style="display:inline-block;background:#0D63DB;color:#ffffff;text-decoration:none;padding:13px 22px;border-radius:10px;font-weight:700;">Quero me inscrever</a></p>
<p style="margin:0 0 24px;font-size:14px;">Prefere pelo WhatsApp? <a href="${WA}" style="color:#16a34a;font-weight:700;">Peça sua vaga por lá</a>.</p>
${p(`Até ${curtoDia(ev)}!`)}
<p style="margin:0;">Tarcísio Nogueira<br>BidPro Brasil</p>
<p style="margin:32px 0 0;font-size:12px;color:#94a3b8;">Você recebe este e-mail porque tem conta no BidPro Brasil. Para não receber mais comunicações como esta, <a href="${unsubUrl}" style="color:#94a3b8;">clique aqui</a>.</p>
</div></body></html>`;
  const texto = [saudacao,
    'Você se cadastrou no BidPro para acompanhar leilões de imóveis. Muita gente para nesse ponto: vê o desconto, fica com medo de errar e deixa a oportunidade passar.',
    `Na próxima ${ev.extenso}, faço uma palestra online e gratuita para resolver isso: como ficar pronto para arrematar em 7 dias.`,
    'Vou mostrar:\n- o que realmente importa antes de dar o primeiro lance;\n- as três análises que separam uma oportunidade de uma armadilha;\n- como definir o seu lance máximo sem comprometer o lucro;\n- como usar a inteligência artificial para analisar mais imóveis em menos tempo.',
    'É um encontro para entender como os leilões funcionam e conhecer a nossa operação. Não precisa ter experiência nem comprar nada.',
    `Quero me inscrever:\n${LP}`,
    `Prefere pelo WhatsApp? Peça sua vaga por lá:\n${WA}`,
    `Até ${curtoDia(ev)}!`,
    'Tarcísio Nogueira\nBidPro Brasil',
    `Para não receber mais comunicações como esta: ${unsubUrl}`].join('\n\n');
  return { assunto, html, texto };
}

export const GET = handler;
export const POST = handler;
async function handler(req) {
  if (!isCronAuthorized(req)) return new Response('unauthorized', { status: 401 });
  if (!SUPABASE_URL || !SERVICE_KEY) return Response.json({ error: 'Supabase ausente' }, { status: 500 });
  const params = new URL(req.url).searchParams;
  const seco = params.get('seco') === '1';
  // `quando` (ISO, ou só a data = 9h de Brasília): a drenagem só manda a partir dessa hora. Sem ele, vai na próxima rodada.
  const q = params.get('quando');
  const quando = q ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(q) ? `${q}T12:00:00Z` : q) : null;
  if (quando && Number.isNaN(quando.getTime())) return Response.json({ error: 'quando inválido' }, { status: 400 });

  // Convite do lançamento VIGENTE (12/12). Sem lançamento no ar, não há o que convidar.
  let ev;
  try { ev = await lancamentoAtual(); } catch (e) { return Response.json({ error: `lançamentos ilegíveis: ${e.message}` }, { status: 502 }); }
  if (!ev) return Response.json({ error: 'nenhum lançamento no ar (Admin › Lançamentos)' }, { status: 409 });
  if (quando && quando.getTime() >= Date.parse(ev.data)) return Response.json({ error: 'quando é depois da palestra' }, { status: 409 });
  const tipo = tipoConvite(ev);
  const r = await sb('rpc/campanha_publico_quente_frio', { method: 'POST', body: JSON.stringify({ p_tipo: tipo }) });
  if (!r.ok) return Response.json({ error: 'público ilegível', status: r.status, detalhe: (await r.text().catch(() => '')).slice(0, 200) }, { status: 502 });
  const publico = await r.json();
  if (!Array.isArray(publico)) return Response.json({ error: 'resposta inesperada do público' }, { status: 502 });

  const linhas = publico.map((x) => {
    const { assunto, html, texto } = montarConvite({ nome: x.nome, unsubUrl: `${BASE}/api/cancelar-alertas?token=${assinarUnsub(x.user_id)}`, ev });
    return { destinatario: x.email, assunto, html, texto_plano: texto, reply_to: null, tipo, user_id: x.user_id, status: 'pendente', prioridade: Math.max(1, x.pontos + 1), agendado_para: quando ? quando.toISOString() : null };
  });
  if (seco) return Response.json({ ok: true, seco: true, total: linhas.length, agendado_para: quando ? quando.toISOString() : null, exemplo: linhas[0] ? { assunto: linhas[0].assunto, prioridade: linhas[0].prioridade } : null });

  let gravados = 0;
  for (let i = 0; i < linhas.length; i += 200) {
    const lote = linhas.slice(i, i + 200);
    const ins = await sb('emails_fila', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(lote) });
    if (!ins.ok) {
      const det = (await ins.text().catch(() => '')).slice(0, 300);
      console.error('[campanha-ppa7d] lote não gravado', ins.status, det);
      return Response.json({ ok: false, gravados, total: linhas.length, erro: `HTTP ${ins.status}: ${det}` }, { status: 502 });
    }
    const ok = await ins.json().catch(() => []);
    gravados += Array.isArray(ok) ? ok.length : 0;
  }
  return Response.json({ ok: gravados === linhas.length, gravados, total: linhas.length });
}
