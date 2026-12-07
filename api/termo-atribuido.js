/**
 * POST /api/termo-atribuido?doc=mandato&imovel=<uuid>  → mandato p/ cliente SEM conta (07/12; ver gerarMandatoImovel)
 * POST /api/termo-atribuido?doc=termo|procuracao&caso=<uuid>|arrematacao=<uuid>|user=<uuid>&ref=2
 *      &taxa=isento|parcelado|vista|parcelado_pago|vista_pago&pago_em=AAAA-MM-DD  (ou os mesmos campos no body)
 * DOIS documentos distintos (dono, 30/09): termo = contratação da assessoria (por contratação;
 * `user`+`ref` quando ainda não há caso — ex.: 2ª assessoria do mesmo cliente em busca de imóvel);
 * procuração = autoriza resolver a arrematação (exige caso/arrematação).
 *
 * Gera o TERMO DE ASSESSORIA + PROCURAÇÃO de uma arrematação atribuída que ficou sem termo — o
 * caso das atribuições anteriores a 30/09 (Marcos Araujo: êxito pago em 17/09, nada assinado).
 * Idempotente: se já houver termo aguardando ou assinado, devolve o mesmo link.
 * Admin/analista, ou CRON_SECRET (cron-manual.yml) para a equipe gerar sem abrir tela.
 */
export const config = { runtime: 'edge' };

import { getAuthUser, getUserRoleById, isCronAuthorized } from './_auth.js';
import { gerarTermoAssessoria, gerarProcuracao, gerarMandatoImovel, TAXAS_INICIAIS } from './_termo-assessoria.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const CORS = { 'Access-Control-Allow-Origin': process.env.APP_ORIGIN || 'https://bidprobrasil.com.br', 'Content-Type': 'application/json' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: CORS });

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: 'Supabase não configurado' }, 500);

  let criadoPor = null;
  if (!isCronAuthorized(req)) {
    const user = await getAuthUser(req);
    if (!user) return json({ error: 'Não autenticado' }, 401);
    const role = await getUserRoleById(user.id);
    if (role !== 'admin' && role !== 'analista') return json({ error: 'Apenas admin/analista.' }, 403);
    criadoPor = user.id;
  }

  let body = {};
  try { body = await req.json(); } catch { /* corpo vazio (cron-manual manda {}) — vale a query */ }
  const q = new URL(req.url).searchParams;
  const uuid = (x) => (/^[0-9a-f-]{36}$/i.test(String(x || '').trim()) ? String(x).trim() : null);
  const arrematacaoId = uuid(q.get('arrematacao') || body?.arrematacao_id);
  const casoId = uuid(q.get('caso') || body?.caso_id);
  const userId = uuid(q.get('user') || body?.user_id);
  const doc = String(q.get('doc') || body?.doc || 'termo');
  // MANDATO para cliente SEM conta (07/12): só o imóvel; a conta e o caso nascem no preenchimento.
  if (doc === 'mandato') {
    const imovelId = uuid(q.get('imovel') || body?.imovel_id);
    if (!imovelId) return json({ error: 'mandato exige imovel (uuid)' }, 400);
    const r = await gerarMandatoImovel(sb, { imovelId, criadoPor });
    return json(r, r.ok ? 200 : 502);
  }
  if (doc === 'procuracao') {
    if (!arrematacaoId && !casoId) return json({ error: 'procuração exige caso ou arrematacao (uuid)' }, 400);
    const r = await gerarProcuracao(sb, { arrematacaoId, casoId, criadoPor });
    return json(r, r.ok ? 200 : 502);
  }
  if (doc !== 'termo') return json({ error: 'doc deve ser termo ou procuracao' }, 400);
  if (!arrematacaoId && !casoId && !userId) return json({ error: 'termo exige caso, arrematacao ou user (uuid)' }, 400);
  const taxaInicial = String(q.get('taxa') || body?.taxa_inicial || '');
  if (!TAXAS_INICIAIS.includes(taxaInicial)) return json({ error: `taxa deve ser ${TAXAS_INICIAIS.join(' | ')}` }, 400);
  const pagoEm = /^\d{4}-\d{2}-\d{2}$/.test(String(q.get('pago_em') || body?.pago_em || '')) ? String(q.get('pago_em') || body?.pago_em) : null;
  const valorPago = Number(q.get('valor_pago') || body?.valor_pago) || null;
  const referencia = String(q.get('ref') || body?.referencia || '').replace(/[^\w-]/g, '').slice(0, 20) || null;

  const r = await gerarTermoAssessoria(sb, { userId, arrematacaoId, casoId, referencia, taxaInicial, pagoEm, valorPago, criadoPor });
  return json(r, r.ok ? 200 : 502);
}
