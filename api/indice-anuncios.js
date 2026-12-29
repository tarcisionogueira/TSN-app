/**
 * GET /api/indice-anuncios?cidade=&uf=&bairro=&tipo= — anúncios que estão NO AR agora na região consultada no Índice.
 * Sem IA e sem custo: o banco lê a listagem pública do portal (cache de 12 h). Não altera o valor do Índice.
 * Resposta: { ok, nivel: 'bairro'|'cidade', anuncios: [...], lido_em } ou { ok:false, motivo } — falha nunca vira "não há anúncios".
 */
export const config = { runtime: 'edge' };

import { getUser, unauthorized } from './_auth.js';
import { checkRateLimit, getIP, rateLimitedResponse } from './_rate-limit.js';
import { alvosVivos, anunciosVivos } from './_indice-anuncio-vivo.js';

const URL_SB = process.env.VITE_SUPABASE_URL, KEY = process.env.SUPABASE_SERVICE_KEY;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

async function buscar(alvos, ate) {
  for (;;) {
    const r = await fetch(`${URL_SB}/rest/v1/rpc/indice_anuncio_vivo_buscar`, { method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_urls: alvos.map((a) => a.url) }) });
    if (!r.ok) throw new Error(`banco HTTP ${r.status} ${(await r.text()).slice(0, 150)}`);
    const lista = await r.json();
    if (!lista.some((x) => x.estado === 'pendente') || Date.now() > ate) return lista;
    await espera(1200);
  }
}

export default async function handler(req) {
  const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' };
  const responde = (o, status = 200) => new Response(JSON.stringify(o), { status, headers });
  if (req.method !== 'GET') return responde({ error: 'Método não permitido' }, 405);
  const rl = await checkRateLimit(`indice-anuncios:${getIP(req)}`, 20, 60_000);
  if (!rl.ok) return rateLimitedResponse(rl.resetAt);
  if (!await getUser(req)) return unauthorized();

  const q = new URL(req.url).searchParams;
  const p = { cidade: (q.get('cidade') || '').slice(0, 80), uf: (q.get('uf') || '').slice(0, 2), bairro: (q.get('bairro') || '').slice(0, 80), tipo: q.get('tipo') };
  const inicio = Date.now();
  try {
    let falhou = false;
    for (const nivel of p.bairro ? ['bairro', 'cidade'] : ['cidade']) {
      const alvos = alvosVivos({ ...p, bairro: nivel === 'bairro' ? p.bairro : null });
      if (!alvos.length) return responde({ ok: false, motivo: 'localidade ou tipo não reconhecido' });
      const lidos = await buscar(alvos, inicio + (nivel === 'bairro' ? 9000 : 17000));
      const anuncios = alvos.flatMap((a) => { const x = lidos.find((l) => l.url === a.url); return x?.estado === 'pronto' ? anunciosVivos(a, x.blocos) : []; });
      if (anuncios.length) return responde({ ok: true, nivel, anuncios, lido_em: lidos.map((l) => l.lido_em).filter(Boolean).sort()[0] || null });
      // 404 = o portal não tem essa página (bairro que ele não cadastra). Pendente, 403 e rede = não consegui ler.
      falhou = lidos.some((l) => l.estado === 'pendente' || (l.estado === 'falhou' && l.status !== 404));
    }
    return responde(falhou ? { ok: false, motivo: 'o portal não respondeu agora' } : { ok: true, nivel: 'cidade', anuncios: [], lido_em: new Date().toISOString() });
  } catch (e) {
    console.error('[indice-anuncios] falhou:', e.message);
    return responde({ ok: false, motivo: 'não consegui buscar agora' }, 503);
  }
}
