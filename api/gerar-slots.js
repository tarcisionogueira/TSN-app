/**
 * POST /api/gerar-slots
 * Gera a grade única de horários (analista + avaliação) para os próximos N dias — ver agenda_grade_gerar().
 * Chamado pelo cron diário ou manualmente pelo admin.
 */
// `export const runtime = 'edge'` (convenção Next) NÃO é reconhecida nestas
// funções /api → rodava no Node e o `new Response()` era ignorado (504). O correto
// aqui é o config.runtime edge — o trabalho é leve (bem abaixo dos 25s do edge).
export const config = { runtime: 'edge' };

import { isCronAuthorized, getAuthUser, getUserRoleById } from './_auth.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const DIAS_FRENTE  = 21; // gera slots para as próximas 3 semanas

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(opts.headers || {}),
    },
  });
}

export default async function handler(req) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 });

  // Aceita cron ou admin autenticado
  const isCron = isCronAuthorized(req);
  if (!isCron) {
    const user = await getAuthUser(req);
    if (!user) return new Response('Unauthorized', { status: 401 });
    const role = await getUserRoleById(user.id);
    if (role !== 'admin') return new Response(JSON.stringify({ error: 'Apenas administradores' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
  }

  // 16/12 (dono): uma grade só para reunião com analista e avaliação da Assessoria (/agendar) — 1 h às 9h,
  // 10h, 14h e 15h, seg–sex, sem feriado nacional. Quem gera é o banco (`agenda_grade_gerar`, idempotente),
  // para as duas tabelas nascerem dos mesmos horários. A versão anterior gerava slots de 30 min aqui, só
  // para `slots_reuniao` (e já parou a agenda 18 dias por um on_conflict faltando — 28/08).
  const r = await sb('rpc/agenda_grade_gerar', { method: 'POST', body: JSON.stringify({ p_dias: DIAS_FRENTE }) });
  const det = await r.text().catch(() => '');
  // Falha ALTO: cron que não gerou tem de devolver não-2xx, senão a Vercel conta como sucesso.
  if (!r.ok) {
    console.error('[gerar-slots] agenda_grade_gerar falhou', r.status, det.slice(0, 300));
    return new Response(JSON.stringify({ error: 'slots_nao_gravados', http: r.status, detalhe: det.slice(0, 300) }),
      { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
  let placar = null;
  try { placar = JSON.parse(det); } catch { placar = det; } // padrao-ok: resposta 2xx do próprio banco; o texto cru vai no retorno
  return new Response(JSON.stringify({ ok: true, ...((placar && typeof placar === 'object') ? placar : { placar }) }),
    { status: 200, headers: { 'Content-Type': 'application/json' } });
}
