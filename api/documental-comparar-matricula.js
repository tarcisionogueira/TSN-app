/**
 * /api/documental-comparar-matricula — tópico "Comparativo com a matrícula atualizada" do relatório documental
 * (22/12, dono). O núcleo está em api/_comparar-matricula.js; o cartorio-servicos-cron chama o mesmo núcleo quando
 * arquiva uma matrícula nova pela ONR.
 *
 * POST { imovel_id, anexo_id?, forcar?, user_id? }  (Bearer do usuário)
 *   → compara a matrícula mais nova da pasta do imóvel (ou `anexo_id`) com a que o relatório DO PRÓPRIO usuário leu.
 *   Equipe pode passar `user_id` para comparar no relatório de um cliente. Não consome cota: só roda quando há
 *   matrícula nova que aquele relatório ainda não comparou (refazer exige `forcar`, e é só da equipe).
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import { getUser, getUserRoleById } from './_auth.js';
import { compararMatricula } from './_comparar-matricula.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EQUIPE = ['admin', 'analista', 'advogado', 'consultor'];

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });
  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Não autenticado' });
  const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  if (!UUID.test(String(b.imovel_id || ''))) return res.status(400).json({ error: 'imovel_id obrigatório' });
  let alvo = user.id;
  let forcar = false;
  if ((b.user_id && b.user_id !== user.id) || b.forcar) {
    const role = await getUserRoleById(user.id);
    if (!EQUIPE.includes(role)) return res.status(403).json({ error: 'Só a equipe compara no relatório de outra pessoa ou refaz o comparativo' });
    if (b.user_id) { if (!UUID.test(String(b.user_id))) return res.status(400).json({ error: 'user_id inválido' }); alvo = b.user_id; }
    forcar = !!b.forcar;
  }
  try {
    const r = await compararMatricula({ imovelId: b.imovel_id, userId: alvo, novaId: b.anexo_id || null, forcar });
    if (!r.ok) return res.status(422).json({ error: r.erro });
    return res.status(200).json({ ok: true, jaFeito: !!r.jaFeito, comparativo: r.comparativo });
  } catch (e) {
    console.error('[comparar-matricula]', e?.message || e);
    return res.status(500).json({ error: String(e?.message || e).slice(0, 300) });
  }
}
