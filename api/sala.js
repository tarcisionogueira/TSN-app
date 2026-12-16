/**
 * GET /palestra/<codigo> → sala da palestra, com a pessoa identificada (ver _sala-link.js). Só redireciona para a sala
 * gravada no banco junto do código, nunca para endereço vindo da URL. O robô de prévia do WhatsApp não conta como abertura.
 */
import { RE_CODIGO, salaComCodigo } from './_sala-link.js';

export const config = { runtime: 'nodejs', maxDuration: 10 };
const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const SITE = 'https://www.bidprobrasil.com.br/';
const RE_ROBO = /whatsapp|facebookexternalhit|meta-external|bot\b|crawler|spider|preview/i;

async function rest(method, path, body) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method, headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status}`);
  return r.json();
}

/** A sala em vigor, para quem tem o link na mão e o banco não achou (ou não leu) o código. */
async function salaGeral() {
  try {
    const v = (await rest('GET', 'app_config?key=eq.wa_sala_palestra&select=value'))?.[0]?.value;
    return (typeof v === 'string' ? JSON.parse(v) : v)?.sala || SITE;
  } catch (e) { console.error('[sala] configuração não lida:', e?.message || e); return SITE; }
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  const codigo = String(req.query?.c || '').toLowerCase();
  if (RE_ROBO.test(req.headers['user-agent'] || '')) {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Palestra BidPro Brasil</title><meta property="og:title" content="Como ficar pronto para arrematar em 7 dias"><meta property="og:description" content="Palestra gratuita e online com Tarcísio Nogueira, da BidPro Brasil."><meta property="og:image" content="${SITE}og-image.jpg"></head><body></body></html>`);
  }
  let link = null;
  if (RE_CODIGO.test(codigo)) {
    try { [link] = await rest('GET', `wa_sala_links?codigo=eq.${codigo}&select=codigo,sala,aberto_em`); } catch (e) { console.error('[sala] código não lido:', e?.message || e); }
  }
  if (!link) return res.redirect(302, await salaGeral());
  const agora = new Date().toISOString();
  await rest('PATCH', `wa_sala_links?codigo=eq.${codigo}&select=codigo`, { ultimo_em: agora, ...(link.aberto_em ? {} : { aberto_em: agora }) })
    .catch((e) => console.error('[sala] abertura não registrada:', e?.message || e));
  return res.redirect(302, salaComCodigo(link.sala, codigo));
}
