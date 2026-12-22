/**
 * /api/revista-publicar-cron — libera a edição do mês da Revista BidPro (vercel.json, 1×/dia, CRON_SECRET).
 *
 * As 12 edições já estão escritas no banco como rascunho, cada uma com `publica_em`. Quando a data chega (horário de
 * Brasília), `revista_publicar_vencidas()` carimba os números do acervo nas páginas de raio-x e põe a edição no ar.
 * Idempotente (`publicada_em`). Edição na data e INCOMPLETA não sai: vira alerta, não revista pela metade.
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { alertarErro } from './_error-alert.js';
import { isCronAuthorized } from './_auth.js';

const SB_URL = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
const SB_KEY = (process.env.SUPABASE_SERVICE_KEY || '').trim();

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) return res.status(401).json({ error: 'Não autorizado' });
  if (!SB_URL || !SB_KEY) return res.status(500).json({ error: 'Supabase não configurado' });
  let motivo = null;
  let saida = null;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/revista_publicar_vencidas`, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
      body: '{}', signal: AbortSignal.timeout(50000),
    });
    const txt = await r.text();
    if (!r.ok) motivo = `HTTP ${r.status}: ${txt.slice(0, 300)}`;
    else {
      saida = JSON.parse(txt);
      if (saida?.incompletas?.length) motivo = `edição na data e incompleta: ${JSON.stringify(saida.incompletas)}`;
    }
  } catch (e) { motivo = String(e?.message || e); }
  if (motivo) {
    await alertarErro({ rota: 'revista-publicar-cron', erro: `A edição da revista não foi liberada: ${motivo}` });
    return res.status(500).json({ ok: false, motivo, ...(saida || {}) });
  }
  return res.status(200).json({ ok: true, ...saida });
}
