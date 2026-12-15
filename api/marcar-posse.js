/**
 * POST /api/marcar-posse — registra a POSSE ou o REGISTRO do imóvel deste caso.
 *   { caso_id }                             → posse (cliente do caso, admin ou analista)
 *   { caso_id, registro_em: 'AAAA-MM-DD' }  → registro na matrícula (só admin/analista; reenviar corrige a data)
 *
 * A assessoria do imóvel CONCLUI com os dois, em qualquer ordem (dono, 15/12; antes bastava a posse).
 * Só então o plano do cliente é reavaliado:
 *   - já era Leilão Club ou Investidor Pro → MANTÉM o plano.
 *   - assessorado com OUTRO imóvel arrematado ainda sem posse ou registro → mantém assessorado.
 *   - assessorado com imóvel PAGO ainda não arrematado (ex.: contratou 2, concluiu 1) → mantém assessorado.
 *   - assessorado no ÚLTIMO → volta ao plano base: 'top2' se há Investidor Pro próprio ativo, senão Explorador.
 *
 * Toda leitura que decide o plano acontece ANTES de gravar e LANÇA se falhar: "não consegui ler" nunca pode
 * virar "não há outro imóvel" e rebaixar quem está em assessoria.
 * Usa service key: o role só muda no servidor (trigger proteger_campos_sensiveis_perfil).
 */
export const config = { runtime: 'edge' };

import { getAuthUser, getUserRoleById } from './_auth.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const CORS = { 'Access-Control-Allow-Origin': process.env.APP_ORIGIN || 'https://bidprobrasil.com.br', 'Content-Type': 'application/json' };

// Roles que MANTÊM o plano após a posse (não são "assessorado"). 'suporte' incluído —
// se um usuário da equipe for cliente de um caso, a posse não pode reescrever o role dele.
const MANTEM_PLANO = ['top2', 'top2_anual', 'clube', 'clube_anual', 'admin', 'analista', 'advogado', 'consultor', 'suporte'];

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: CORS });

export default async function handler(req) {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: 'Supabase não configurado' }, 500);

  const user = await getAuthUser(req);
  if (!user) return json({ error: 'Não autenticado' }, 401);

  let body;
  try { body = await req.json(); } catch { return json({ error: 'JSON inválido' }, 400); }
  const casoId = body?.caso_id;
  if (!casoId) return json({ error: 'caso_id obrigatório' }, 400);

  const ehRegistro = body.registro_em !== undefined;
  let registroNovo = null;
  if (ehRegistro) {
    registroNovo = validarData(body.registro_em);
    if (!registroNovo) return json({ error: 'Informe uma data de registro válida, que não seja futura.' }, 400);
  }

  const id = encodeURIComponent(casoId);
  let caso;
  try { [caso] = await ler(`casos?id=eq.${id}&select=id,cliente_id,arrematado_em,posse_em,registro_em,status_etapa&limit=1`); }
  catch (e) { console.error('[marcar-posse] leitura do caso', e.message); return json({ error: ERRO_TEMPORARIO }, 502); }
  if (!caso) return json({ error: 'Caso não encontrado' }, 404);
  const role = await getUserRoleById(user.id);
  const ehStaff = role === 'admin' || role === 'analista';
  if (ehRegistro && !ehStaff) return json({ error: 'Só a equipe informa a data do registro.' }, 403);
  if (caso.cliente_id !== user.id && !ehStaff) return json({ error: 'Sem permissão para este caso.' }, 403);
  if (ehRegistro && !caso.arrematado_em) return json({ error: 'Este caso ainda não tem arremate sinalizado.' }, 409);

  // Posse é idempotente (mantém a 1ª data); registro aceita correção.
  const mudanca = ehRegistro
    ? { registro_em: registroNovo }
    : { posse_em: caso.posse_em || new Date().toISOString(), status_etapa: 'pos_arrematacao' };
  const depois = { ...caso, ...mudanca };
  const concluida = !!(depois.posse_em && depois.registro_em);
  // Só a TRANSIÇÃO reavalia o plano: corrigir a data de um caso já concluído não pode rebaixar o cliente
  // que, nesse meio tempo, contratou outra assessoria.
  const concluiuAgora = concluida && !(caso.posse_em && caso.registro_em);

  let plano = { roleNovo: null, outroAberto: false };
  if (concluiuAgora && caso.cliente_id) {
    try { plano = await decidirPlano(caso.cliente_id, casoId); }
    catch (e) { console.error('[marcar-posse] decisão do plano', e.message); return json({ error: ERRO_TEMPORARIO }, 502); }
  }

  try { await gravar(`casos?id=eq.${id}`, mudanca); }
  catch (e) { console.error('[marcar-posse] PATCH casos', e.message); return json({ error: ERRO_TEMPORARIO }, 502); }

  if (plano.roleNovo) {
    try { await gravar(`perfis?id=eq.${encodeURIComponent(caso.cliente_id)}`, { role: plano.roleNovo }); }
    catch (e) {
      console.error('[marcar-posse] PATCH perfis', e.message);
      // Desfaz a data para a repetição voltar a ser uma transição; senão o plano ficaria errado sem novo gatilho.
      const desfazer = ehRegistro ? { registro_em: caso.registro_em } : { posse_em: caso.posse_em, status_etapa: caso.status_etapa };
      try { await gravar(`casos?id=eq.${id}`, desfazer); }
      catch (e2) { console.error('[marcar-posse] NÃO desfez o caso', casoId, e2.message); }
      return json({ error: ERRO_TEMPORARIO }, 502);
    }
  }

  const reduziu = plano.roleNovo === 'explorador';
  return json({ ok: true, posse_em: depois.posse_em, registro_em: depois.registro_em, status_etapa: depois.status_etapa,
    concluida, concluiu_agora: concluiuAgora, reduziu, role_novo: plano.roleNovo, mantido: !reduziu,
    outro_imovel_em_assessoria: plano.outroAberto });
}

const ERRO_TEMPORARIO = 'Não foi possível salvar agora. Nada foi concluído; tente novamente em instantes.';

async function ler(path) {
  const r = await sb(path);
  if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status}`);
  const d = await r.json();
  if (!Array.isArray(d)) throw new Error(`${path.split('?')[0]}: resposta inesperada`);
  return d;
}
// Confere a LINHA alterada: PATCH que não alcança nada responde 2xx com lista vazia.
async function gravar(path, campos) {
  const r = await sb(path, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify(campos) });
  if (!r.ok) throw new Error(`PATCH ${path.split('?')[0]} HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  if (!(await r.json()).length) throw new Error(`PATCH ${path.split('?')[0]} não alterou linha`);
}

// 'AAAA-MM-DD' real e não futura (dia de Brasília) → meio-dia de Brasília, para o dia não escorregar no fuso.
export function validarData(v, agora = Date.now()) {
  const s = String(v || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s < '2000-01-01') return null;
  const d = new Date(`${s}T15:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null;
  if (s > new Date(agora - 3 * 3600e3).toISOString().slice(0, 10)) return null;
  return d.toISOString();
}

// A assessoria é POR IMÓVEL, o plano é da CONTA. roleNovo null = não mexe.
async function decidirPlano(clienteId, casoId) {
  const cid = encodeURIComponent(clienteId);
  const [cliente] = await ler(`perfis?id=eq.${cid}&select=role,asaas_id,plano_ciclo,plano_pago_em,plano_vencimento,inadimplente_desde&limit=1`);
  if (!cliente) throw new Error('perfil do cliente não encontrado');
  if (!cliente.role || cliente.role === 'explorador' || MANTEM_PLANO.includes(cliente.role)) return { roleNovo: null, outroAberto: false };
  // Só conta o caso REALMENTE arrematado: mera análise (arrematado_em nulo) não é assessoria ativa.
  const outros = await ler(`casos?cliente_id=eq.${cid}&id=neq.${encodeURIComponent(casoId)}&arrematado_em=not.is.null&or=(posse_em.is.null,registro_em.is.null)&select=id&limit=1`);
  if (outros.length) return { roleNovo: null, outroAberto: true };
  // Contratou mais imóveis do que arrematou (dono, 15/12): a assessoria paga continua. A conta mora no banco, a
  // mesma que concluir_assessorias_entregues() usa.
  const rs = await sb('rpc/assessoria_saldo_contratado', { method: 'POST', body: JSON.stringify({ p_user: clienteId }) });
  if (!rs.ok) throw new Error(`assessoria_saldo_contratado HTTP ${rs.status}`);
  const saldo = await rs.json();
  if (!Number.isInteger(saldo)) throw new Error('assessoria_saldo_contratado: resposta inesperada');
  if (saldo > 0) return { roleNovo: null, outroAberto: true };
  return { roleNovo: (await temAssinaturaProAtiva(clienteId, cliente)) ? 'top2' : 'explorador', outroAberto: false };
}

// Há Investidor Pro ATIVO por baixo da assessoria? Checa, nesta ordem: (a) recorrência
// MONTHLY no espelho local do MP; (b) Pro ANUAL (recorrente ou avulso) pela âncora do perfil
// (plano_ciclo='anual' com plano_vencimento no futuro — reancorado a cada renovação);
// (c) subscription ativa no Asaas (MONTHLY 49,90 ou YEARLY 449,90). NUNCA conta se o cliente
// está inadimplente (reembolso/chargeback derrubou a âncora — R-4/P2.2). A parcela de
// assessoria (500, 12×) NÃO conta como plano base. LANÇA se não conseguir ler: falha não é "não tem Pro".
async function temAssinaturaProAtiva(userId, cliente) {
  const asaasId = cliente?.asaas_id;
  if (cliente?.inadimplente_desde) return false; // reembolsado/em atraso não tem plano base ativo
  const rows = await ler(`mp_assinaturas?user_id=eq.${encodeURIComponent(userId)}&status=eq.authorized&plano_key=like.top2*&select=mp_assinatura_id&limit=1`);
  if (rows.length) return true;
  // (b) Pro anual: âncora por plano_vencimento (reancorado na renovação; não expira no ano 2).
  if (/anual/i.test(cliente?.plano_ciclo || '') && cliente?.plano_vencimento) {
    const venc = new Date(cliente.plano_vencimento).getTime();
    if (Number.isFinite(venc) && venc > Date.now()) return true;
  }
  const ASAAS_KEY = (process.env.ASAAS_API_KEY || '').trim();
  if (!asaasId || !ASAAS_KEY) return false;
  const ASAAS_URL = process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
  const r = await fetch(`${ASAAS_URL}/subscriptions?customer=${encodeURIComponent(asaasId)}&status=ACTIVE&limit=50`, { headers: { access_token: ASAAS_KEY } });
  if (!r.ok) throw new Error(`asaas subscriptions HTTP ${r.status}`);
  const data = await r.json();
  return (data?.data || []).some(s => {
    const v = Number(s.value) || 0;
    return (s.cycle === 'MONTHLY' && v >= 40 && v <= 120) || (s.cycle === 'YEARLY' && v >= 350 && v <= 500);
  });
}
