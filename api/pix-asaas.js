/**
 * POST /api/pix-asaas — Pix sem taxa da página pública da cobrança avulsa (/cobranca/:id).
 *   { acao:'gerar', cobranca_id }              → cria/reaproveita o Pix e abre a conferência (30 em 30 s, 10 min)
 *   { acao:'conferir', cobranca_id, manual? }  → consulta o Asaas e dá baixa se pago
 * Público como o resto da página: o uuid da cobrança é a credencial, e o valor vem sempre do banco. Ver _pix-asaas.js.
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };
import { checkRateLimit, getIP, rateLimitedRes } from './_rate-limit.js';
import { completo } from './_dados-nf.js';
import { gerar, conferir } from './_pix-asaas.js';

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  const rl = await checkRateLimit(`pix-asaas:${getIP(req)}`, 20, 60_000);
  if (!rl.ok) return rateLimitedRes(res, rl.resetAt);
  const { acao, cobranca_id, manual } = req.body || {};
  const id = String(cobranca_id || '');
  if (!RE_UUID.test(id)) return res.status(400).json({ error: 'cobranca_id inválido' });
  if (!['gerar', 'conferir'].includes(acao)) return res.status(400).json({ error: 'Ação inválida.' });
  try {
    const out = acao === 'gerar' ? await gerar(id, { nfCompleta: completo }) : await conferir(id, { manual: manual === true });
    if (out.erro) return res.status(out.http || 400).json({ error: out.erro, indisponivel: !!out.indisponivel });
    return res.status(200).json({ ok: true, pix: out.pix });
  } catch (e) {
    console.error('[pix-asaas]', acao, id, e?.message || e);
    return res.status(502).json({ error: 'Não consegui falar com o Asaas agora. Tente em instantes.', indisponivel: true });
  }
}
