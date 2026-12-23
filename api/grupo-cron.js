/**
 * /api/grupo-cron?grupo=<nome> — dispara, em fila, as rotinas de um grupo de api/_grupos-cron.js.
 *
 * Uma rotina que falha não impede as seguintes. Quem passa de 55 s continua rodando do lado de lá (mesmo desenho do
 * cartório em inter-cobrancas-cron); o grupo só deixa de esperar. Falha é avisada e devolvida como 500, nunca como ok.
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { isCronAuthorized } from './_auth.js';
import { alertarErro } from './_error-alert.js';
import { GRUPOS, rotasDoDia } from './_grupos-cron.js';

const ESPERA_MS = 55000;

async function disparar(base, rota) {
  const t0 = Date.now();
  try {
    const r = await fetch(`${base}/api/${rota}`, {
      headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` }, signal: AbortSignal.timeout(ESPERA_MS),
    });
    if (r.ok) return { rota, ok: true, ms: Date.now() - t0 };
    return { rota, ok: false, erro: `HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 150)}` };
  } catch (e) {
    if (e?.name === 'TimeoutError') return { rota, ok: true, sem_resposta: true, ms: Date.now() - t0 };
    return { rota, ok: false, erro: String(e?.cause?.code || e?.message || e).slice(0, 150) };
  }
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) return res.status(401).json({ error: 'Não autorizado' });
  const grupo = String(req.query?.grupo || '');
  if (!Object.hasOwn(GRUPOS, grupo)) return res.status(400).json({ ok: false, erro: 'grupo desconhecido' });

  // Com www: o domínio sem www redireciona, e o redirecionamento perde o cabeçalho de autorização.
  const base = (process.env.APP_BASE_URL || 'https://www.bidprobrasil.com.br').replace('://bidprobrasil', '://www.bidprobrasil');
  const resultados = [];
  for (const rota of rotasDoDia(grupo)) resultados.push(await disparar(base, rota));

  const falhas = resultados.filter((r) => !r.ok);
  const detalhe = `${resultados.length - falhas.length} de ${resultados.length} ok${falhas.length ? ` · falhou: ${falhas.map((f) => f.rota).join(', ')}` : ''}`;
  for (const f of falhas) alertarErro({ rota: `grupo-cron:${f.rota}`, erro: f.erro, extra: { grupo } });

  try {
    const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const chave = process.env.SUPABASE_SERVICE_KEY;
    const r = await fetch(`${url}/rest/v1/sistema_heartbeat?on_conflict=chave`, {
      method: 'POST',
      headers: { apikey: chave, Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ chave: `grupo_cron_${grupo}`, ultimo_em: new Date().toISOString(), detalhe }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error('[grupo-cron] carimbo', r.status);
  } catch (e) { console.error('[grupo-cron] carimbo:', e?.message || e); }

  console.log('[grupo-cron]', grupo, JSON.stringify(resultados));
  return res.status(falhas.length ? 500 : 200).json({ ok: !falhas.length, grupo, resultados });
}
