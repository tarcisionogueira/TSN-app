/**
 * POST /api/sinalizar-arremate-veiculo  { veiculo_id, valor, data? }
 * O cliente sinaliza "Arrematei este veículo" (18/12, pedido do dono). Efeito: nasce um caso em
 * `veiculo_casos` (etapa "arrematado", SEM assessoria) com os dados do lote copiados do acervo, e a equipe
 * é avisada no celular. A partir daí o caso segue na tela /admin/veiculos-arrematados: a equipe ativa a
 * assessoria (5%, mínimo da regra_negocio), gera termo + cobrança, e o cliente aceita termo + procuração
 * no ato do pagamento.
 *
 * Mesma porta do imóvel (api/sinalizar-arremate.js): SÓ assessorado/clube/equipe declara arremate. A
 * assessoria de veículo continua NÃO pública (regra assessoria_veiculo.lancamento_manual): o cliente só
 * REGISTRA o arremate; contratar continua sendo ato da equipe. O insert usa a service key porque o RLS de
 * veiculo_casos só deixa a equipe lançar — por isso a regra de papel é conferida aqui.
 *
 * Idempotente: o mesmo cliente sinalizando de novo recebe o caso que já existe; outro cliente → 409.
 */
export const config = { runtime: 'edge' };

import { getUser, unauthorized } from './_auth.js';
import { checkRateLimit, getIP, rateLimitedResponse } from './_rate-limit.js';
import { avisarNoCelular } from './_push-equipe.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PODE = ['assessorado', 'clube', 'admin', 'analista'];

const sb = (path, opts = {}) => fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
  ...opts, signal: AbortSignal.timeout(10000),
  headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
});

export default async function handler(req) {
  const cors = { 'Access-Control-Allow-Origin': process.env.APP_ORIGIN || 'https://bidprobrasil.com.br', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Content-Type': 'application/json' };
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: cors });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return json({ error: 'Supabase não configurado' }, 500);

  const rl = await checkRateLimit(`sinalizar-arremate-veiculo:${getIP(req)}`, 20, 60_000);
  if (!rl.ok) return rateLimitedResponse(rl.resetAt);

  const user = await getUser(req);
  if (!user) return unauthorized();

  let body;
  try { body = await req.json(); } catch { return json({ error: 'JSON inválido' }, 400); }
  const veiculoId = String(body?.veiculo_id || '').trim();
  if (!UUID_RE.test(veiculoId)) return json({ error: 'veiculo_id inválido' }, 400);
  const valor = Number(body?.valor);
  if (!Number.isFinite(valor) || valor <= 0) return json({ error: 'Informe por quanto você arrematou (valor do arremate).' }, 400);
  const data = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.data || '')) ? body.data : new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);

  try {
    // Papel: falha ao ler NÃO vira "sem permissão" silencioso (forma nº 2).
    const rP = await sb(`perfis?id=eq.${user.id}&select=role,nome&limit=1`);
    if (!rP.ok) return json({ error: 'Não foi possível verificar seu plano agora. Tente de novo.' }, 502);
    const [perfil] = await rP.json();
    if (!PODE.includes(perfil?.role)) {
      return json({ error: 'O registro de arremate é exclusivo dos planos Assessoria e Leilão Club. Fale com a equipe para registrar.' }, 403);
    }

    // Já existe caso (não cancelado) para este lote?
    const rEx = await sb(`veiculo_casos?veiculo_id=eq.${veiculoId}&etapa=neq.cancelado&select=id,cliente_id&limit=1`);
    if (!rEx.ok) return json({ error: `Não consegui conferir se o arremate já foi registrado (HTTP ${rEx.status}).` }, 502);
    const [ex] = await rEx.json();
    if (ex) {
      if (ex.cliente_id === user.id) return json({ ok: true, caso_id: ex.id, ja_existia: true });
      return json({ error: 'Este veículo já tem um arremate registrado no BidPro. Se foi você quem arrematou, fale com a equipe.' }, 409);
    }

    const rV = await sb(`veiculos_leilao?id=eq.${veiculoId}&select=titulo,marca,modelo,ano_fabricacao,ano_modelo,cor,placa,chassi,renavam,leiloeiro,link_lote,valor_fipe,cidade,estado,patio&limit=1`);
    if (!rV.ok) return json({ error: `Não consegui ler o veículo (HTTP ${rV.status}).` }, 502);
    const [v] = await rV.json();
    if (!v) return json({ error: 'Veículo não encontrado no acervo.' }, 404);

    const ins = await sb('veiculo_casos', {
      method: 'POST', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        cliente_id: user.id, veiculo_id: veiculoId, criado_por: user.id,
        titulo: String(v.titulo || [v.marca, v.modelo].filter(Boolean).join(' ') || 'Veículo').slice(0, 300),
        marca: v.marca, modelo: v.modelo, ano_fabricacao: v.ano_fabricacao, ano_modelo: v.ano_modelo, cor: v.cor,
        placa: v.placa, chassi: v.chassi, renavam: v.renavam, leiloeiro: v.leiloeiro, link_lote: v.link_lote,
        valor_fipe: v.valor_fipe, local_retirada: v.patio || [v.cidade, v.estado].filter(Boolean).join('/') || null,
        valor_arremate: valor, data_arremate: data, etapa: 'arrematado', assessoria: false,
        observacoes: 'Arremate sinalizado pelo cliente no app.',
      }),
    });
    if (!ins.ok) {
      const corpo = await ins.text().catch(() => '');
      console.error('[sinalizar-arremate-veiculo] insert falhou', ins.status, corpo.slice(0, 300));
      return json({ error: 'Não foi possível registrar o arremate agora. Tente novamente em instantes.' }, 502);
    }
    const [caso] = await ins.json();
    if (!caso?.id) return json({ error: 'O banco não devolveu o caso registrado.' }, 502);

    // Avisos best-effort: o registro já está gravado; falha aqui só fica no log.
    try {
      await sb('rpc/registrar_atividade', { method: 'POST', body: JSON.stringify({
        p_user_id: user.id, p_evento: 'arremate',
        p_detalhe: `Arremate de veículo sinalizado — R$ ${Math.round(valor).toLocaleString('pt-BR')} · ${String(caso.titulo).slice(0, 80)}`,
        p_meta: { veiculo_id: veiculoId, veiculo_caso_id: caso.id, valor } }) });
    } catch (e) { console.warn('[sinalizar-arremate-veiculo] atividade não registrada:', e?.message || e); }
    try {
      const rA = await sb('perfis?role=eq.admin&select=id');
      const admins = rA.ok ? (await rA.json()).map(a => a.id) : [];
      if (!rA.ok) console.warn('[sinalizar-arremate-veiculo] admins ilegíveis:', rA.status);
      await avisarNoCelular(admins, {
        title: '🚗 Arremate de veículo sinalizado',
        body: `${perfil?.nome || 'Cliente'} · ${String(caso.titulo).slice(0, 60)} · R$ ${Math.round(valor).toLocaleString('pt-BR')}`,
        url: '/#/admin/veiculos-arrematados', tag: `veiculo-arremate-${caso.id}`,
      });
    } catch (e) { console.warn('[sinalizar-arremate-veiculo] push não saiu:', e?.message || e); }

    return json({ ok: true, caso_id: caso.id });
  } catch (e) {
    console.error('[sinalizar-arremate-veiculo]', e?.message || e);
    return json({ error: 'Falha ao sinalizar o arremate. Tente novamente.' }, 500);
  }
}
