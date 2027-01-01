/**
 * GET /api/campanha-r1-enfileirar — e-mail do Investidor Pro por R$ 1 no primeiro mês (01/01/2027, dono). CRON_SECRET.
 * Não envia: põe um e-mail por pessoa em `emails_fila` e a drenagem manda. Sem a oferta aberta, recusa (409): e-mail com link
 * desligado levaria a pessoa a um erro. `?seco=1` só conta, com a oferta aberta ou não.
 * Público e idempotência ficam no banco (`campanha_publico_quente_frio('campanha_pro_r1')`): rodar de novo só pega quem ainda não tem.
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { isCronAuthorized } from './_auth.js';
import { assinarUnsub } from './cancelar-alertas.js';
import { primeiroNome } from './campanha-ppa7d-enfileirar.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const BASE = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
const SITE = 'https://www.bidprobrasil.com.br';
export const TIPO = 'campanha_pro_r1';
const WA = 'https://wa.me/551151044959?text=' + encodeURIComponent('Oi! Quero conhecer o Investidor Pro por R$ 1 no primeiro mês.');

const sb = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
  ...opts, headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) }, signal: AbortSignal.timeout(20000),
});
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (v) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: Number.isInteger(Number(v)) ? 0 : 2, maximumFractionDigits: 2 })}`;
/** Último dia da oferta em Brasília (a validade é a meia-noite seguinte). */
export const ultimoDia = (validade) => new Date(Date.parse(validade) - 1000).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });

export function montarEmailR1({ nome, unsubUrl, oferta, cheio }) {
  const n = primeiroNome(nome);
  const de = brl(oferta.recorrente_preco), por = brl(cheio), ate = ultimoDia(oferta.validade_ate);
  const link = `${SITE}/?utm_source=email&utm_medium=campanha&utm_campaign=pro_primeiro_mes#/promo/${oferta.codigo}`;
  const saudacao = n ? `Olá, ${n}, tudo bem?` : 'Olá, tudo bem?';
  const corpo = [
    'Em fevereiro faz 9 anos que comecei nos leilões. Para marcar a data, abri uma condição especial para você conhecer o Investidor Pro, o plano que analisa o imóvel de leilão com você antes do lance.',
    `O primeiro mês custa ${de}. A partir do segundo, são ${por} por mês, no mesmo cartão. Você cancela quando quiser, sem multa.`,
    // 01/01/2027 (dono): a conta gratuita não tem análises; quem assina por R$ 1 é Investidor Pro e tem as 10 do plano.
    `As análises não fazem parte da sua conta gratuita. Como Investidor Pro, você faz até ${oferta.limite_relatorios} de mercado e ${oferta.limite_relatorios} de documentos já no primeiro mês e vê quanto o imóvel vale e o que o edital e a matrícula dizem.`,
    oferta.lote_vagas ? `São ${oferta.lote_vagas} vagas, só para quem nunca assinou. A oferta vai até ${ate} ou até as vagas acabarem.`
      : `A oferta vai até ${ate} e é só para quem nunca assinou.`,
  ];
  const assunto = `${n ? `${n}, c` : 'C'}onheça o Investidor Pro por ${de} no primeiro mês`;
  const p = (t) => `<p style="margin:0 0 16px;">${t}</p>`;
  const html = `<!DOCTYPE html><html lang="pt-BR"><body style="margin:0;background:#ffffff;">
<span style="display:none;max-height:0;overflow:hidden;">Depois, ${por} por mês. Cancele quando quiser.</span>
<div style="max-width:560px;margin:0 auto;padding:24px 20px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;font-size:15px;line-height:1.6;color:#1e293b;">
${p(esc(saudacao))}
${corpo.map((t) => p(esc(t))).join('\n')}
<p style="margin:8px 0 12px;"><a href="${link}" style="display:inline-block;background:#0D63DB;color:#ffffff;text-decoration:none;padding:13px 22px;border-radius:10px;font-weight:700;">Começar por ${de}</a></p>
<p style="margin:0 0 24px;font-size:14px;">Ficou com dúvida? <a href="${WA}" style="color:#16a34a;font-weight:700;">Fale com a gente no WhatsApp</a>.</p>
${p('Atenciosamente,')}
<p style="margin:0;">Tarcísio Nogueira<br>BidPro Brasil</p>
<p style="margin:32px 0 0;font-size:12px;color:#94a3b8;">Você recebe este e-mail porque tem conta no BidPro Brasil. Para não receber mais comunicações como esta, <a href="${unsubUrl}" style="color:#94a3b8;">clique aqui</a>.</p>
</div></body></html>`;
  const texto = [saudacao, ...corpo, `Começar por ${de}:\n${link}`, `Ficou com dúvida? Fale com a gente no WhatsApp:\n${WA}`, 'Atenciosamente,',
    'Tarcísio Nogueira\nBidPro Brasil', `Para não receber mais comunicações como esta: ${unsubUrl}`].join('\n\n');
  return { assunto, html, texto };
}

export const GET = handler;
export const POST = handler;
async function handler(req) {
  if (!isCronAuthorized(req)) return new Response('unauthorized', { status: 401 });
  if (!SUPABASE_URL || !SERVICE_KEY) return Response.json({ error: 'Supabase ausente' }, { status: 500 });
  const seco = new URL(req.url).searchParams.get('seco') === '1';
  const [rO, rP, rQ] = await Promise.all([
    sb('links_promo?so_primeira_vez=is.true&select=codigo,ativo,validade_ate,recorrente_preco,limite_relatorios,lote_vagas,lote_esgotado_em&limit=1'),
    sb('planos_config?plano_key=eq.top2&ativo=is.true&select=preco'),
    sb('rpc/campanha_publico_quente_frio', { method: 'POST', body: JSON.stringify({ p_tipo: TIPO }) }),
  ]);
  const ruim = [['oferta', rO], ['plano', rP], ['público', rQ]].find(([, r]) => !r.ok);
  if (ruim) return Response.json({ error: `${ruim[0]} ilegível`, status: ruim[1].status }, { status: 502 });
  const [[oferta], [plano], publico] = await Promise.all([rO.json(), rP.json(), rQ.json()]);
  if (!oferta || !Number(plano?.preco) || !Array.isArray(publico)) return Response.json({ error: 'oferta, plano ou público ausente' }, { status: 502 });
  const aberta = oferta.ativo && Date.parse(oferta.validade_ate) > Date.now() && !oferta.lote_esgotado_em;
  if (seco) return Response.json({ ok: true, seco: true, total: publico.length, oferta_aberta: !!aberta });
  if (!aberta) return Response.json({ error: 'a oferta de R$ 1 está desligada ou esgotada: nada foi posto na fila' }, { status: 409 });

  const linhas = publico.map((x) => {
    const unsubUrl = `${BASE}/api/cancelar-alertas?token=${assinarUnsub(x.user_id)}`;
    const { assunto, html, texto } = montarEmailR1({ nome: x.nome, unsubUrl, oferta, cheio: plano.preco });
    return { destinatario: x.email, assunto, html, texto_plano: texto, reply_to: null, tipo: TIPO, user_id: x.user_id, status: 'pendente', prioridade: 1 + (x.pontos || 0) };
  });
  let gravados = 0;
  for (let i = 0; i < linhas.length; i += 200) {
    const ins = await sb('emails_fila', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(linhas.slice(i, i + 200)) });
    if (!ins.ok) return Response.json({ ok: false, gravados, total: linhas.length, erro: `HTTP ${ins.status}: ${(await ins.text().catch(() => '')).slice(0, 300)}` }, { status: 502 });
    gravados += (await ins.json()).length;
  }
  return Response.json({ ok: gravados === linhas.length, gravados, total: linhas.length });
}
