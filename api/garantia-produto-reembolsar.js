/**
 * POST /api/garantia-produto-reembolsar  { compra_id, motivo? }
 *
 * Garantia da OFERTA DE CAMPANHA (dono, 13/12): a palestra do PPA7D promete 15 dias de garantia incondicional.
 * O reembolso é EFETIVADO só pelo dono ou pelo Romualdo — quem pode, o prazo e a compra são decididos no banco por
 * `garantia_campanha_avaliar` (regra `produto.garantia_campanha`, lista em `app_config.garantia_efetivadores`).
 * Este arquivo é transporte: reserva a compra, pede o estorno integral ao gateway (Mercado Pago ou Asaas, que é o
 * principal do PPA7D) e devolve. Quem tira o acesso é o webhook do gateway (`estornar_compra_produto`).
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

import { getUser } from './_auth.js';
import { pedidoRepetido, CORPO_REPETIDO } from './_pedido-unico.js';

const SB_URL = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
const SB_KEY = (process.env.SUPABASE_SERVICE_KEY || '').trim();
const MP_TOKEN = (process.env.MP_ACCESS_TOKEN || '').trim();
const ASAAS_KEY = (process.env.ASAAS_API_KEY || '').trim();
const ASAAS_URL = process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
const RE_UUID = /^[0-9a-f-]{36}$/i;

const MOTIVOS = {
  so_dono_ou_romualdo: 'Só o Tarcísio ou o Romualdo podem efetivar este reembolso.',
  compra_inexistente: 'Compra não encontrada.',
  compra_nao_ativa: 'A compra não está ativa (já estornada ou não paga).',
  ja_reembolsada: 'Esta compra já foi reembolsada pela garantia.',
  sem_oferta_campanha: 'Compra sem a oferta da campanha: a garantia estendida não se aplica (vale a regra geral).',
  oferta_sem_garantia: 'A oferta desta compra não tem garantia configurada.',
  sem_data_de_pagamento: 'Compra sem data de pagamento registrada; confira no painel do gateway.',
  fora_do_prazo: 'Fora do prazo da garantia.',
  gateway_nao_suportado: 'Pagamento fora do Mercado Pago e do Asaas (ex.: registro manual): faça o estorno por fora.',
  regra_inativa: 'A garantia de campanha está desligada (regra_negocio produto.garantia_campanha).',
};

async function sb(path, init = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    signal: AbortSignal.timeout(10000),
  });
  const txt = await r.text();
  let j = null; try { j = txt ? JSON.parse(txt) : null; } catch { j = txt; } // corpo não-JSON segue como texto no erro abaixo
  if (!r.ok) throw new Error(`supabase ${path.split('?')[0]}: HTTP ${r.status} ${String(txt).slice(0, 200)}`);
  return j;
}

// GET: a lista para o painel do Atendimento (só para quem efetiva). Cada linha traz o veredito do MESMO avaliador
// do POST — a tela não decide nada sozinha.
async function listar(user, res) {
  let efet;
  try {
    const cfg = await sb('app_config?key=eq.garantia_efetivadores&select=value');
    efet = JSON.parse(cfg?.[0]?.value || 'null');
  } catch (e) {
    console.error('[garantia-produto] efetivadores ilegíveis:', e?.message || e);
    res.status(503).json({ error: 'Não consegui conferir quem pode efetivar.' }); return;
  }
  if (!Array.isArray(efet) || !efet.includes(user.id)) { res.status(403).json({ error: MOTIVOS.so_dono_ou_romualdo }); return; }

  const desde = new Date(Date.now() - 60 * 86400e3).toISOString();
  // Curso com garantia própria no cadastro (cursos_admin.garantia_dias, 22/12): a compra sem código também entra.
  const comGarantia = await sb('cursos_admin?garantia_dias=gt.0&select=id,garantia_dias');
  const origem = comGarantia.length ? `or(oferta_campanha.not.is.null,produto_id.in.(${comGarantia.map((c) => c.id).join(',')}))` : 'oferta_campanha.not.is.null';
  const compras = await sb(`compras_produtos?via_bonus=is.false&status=neq.pendente&and=(${origem},or(pago_em.gte.${desde},criado_em.gte.${desde}))&select=id,user_id,produto_tipo,produto_id,valor,status,pago_em,oferta_campanha,garantia_reembolso_em&order=pago_em.desc.nullslast&limit=100`);
  if (!compras.length) { res.status(200).json({ compras: [] }); return; }
  const ids = [...new Set(compras.map((c) => c.user_id))].join(',');
  const prods = [...new Set(compras.map((c) => c.produto_id))].join(',');
  const [perfis, cursos, ebooks, ofertas] = await Promise.all([
    sb(`perfis?id=in.(${ids})&select=id,nome`),
    sb(`cursos_admin?id=in.(${prods})&select=id,titulo`),
    sb(`ebooks_admin?id=in.(${prods})&select=id,titulo`),
    sb('produto_oferta_campanha?select=codigo,produto_id,garantia_dias'),
  ]);
  const nome = Object.fromEntries(perfis.map((p) => [p.id, p]));
  const titulo = Object.fromEntries([...cursos, ...ebooks].map((p) => [p.id, p.titulo]));
  const lista = [];
  for (const c of compras) {
    const av = await sb('rpc/garantia_campanha_avaliar', { method: 'POST', body: JSON.stringify({ p_compra: c.id, p_quem: user.id }) });
    const dias = ofertas.find((o) => o.codigo === c.oferta_campanha && o.produto_id === c.produto_id)?.garantia_dias
      || (!c.oferta_campanha && comGarantia.find((g) => g.id === c.produto_id)?.garantia_dias) || null;
    lista.push({
      id: c.id, user_id: c.user_id, nome: nome[c.user_id]?.nome || null, 
      produto: titulo[c.produto_id] || c.produto_tipo, valor: c.valor, status: c.status, pago_em: c.pago_em, oferta: c.oferta_campanha || 'garantia do curso',
      garantia_ate: c.pago_em && dias ? new Date(Date.parse(c.pago_em) + dias * 86400e3).toISOString() : null,
      reembolsada_em: c.garantia_reembolso_em, pode: !!av?.pode, motivo: av?.pode ? null : (MOTIVOS[av?.motivo] || av?.motivo || 'não conferido'),
    });
  }
  res.status(200).json({ compras: lista });
}

export default async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') { res.status(405).json({ error: 'Método não permitido' }); return; }
  if (!SB_URL || !SB_KEY) { res.status(500).json({ error: 'Servidor sem configuração de banco.' }); return; }

  const user = await getUser(req);
  if (!user?.id) { res.status(401).json({ error: 'Não autorizado' }); return; }
  if (req.method === 'GET') {
    try { await listar(user, res); } catch (e) {
      console.error('[garantia-produto] lista:', e?.message || e);
      res.status(502).json({ error: 'Não consegui ler as compras agora.' });
    }
    return;
  }
  if (await pedidoRepetido(req, 'garantia-produto-reembolsar')) { res.status(409).json(CORPO_REPETIDO); return; }
  const compraId = String(req.body?.compra_id || '');
  if (!RE_UUID.test(compraId)) { res.status(400).json({ error: 'compra_id inválido' }); return; }
  const motivo = String(req.body?.motivo || '').trim().slice(0, 300) || null;

  let av;
  try {
    av = await sb('rpc/garantia_campanha_avaliar', { method: 'POST', body: JSON.stringify({ p_compra: compraId, p_quem: user.id }) });
  } catch (e) {
    console.error('[garantia-produto] avaliação ilegível:', e?.message || e);
    res.status(503).json({ error: 'Não consegui conferir a garantia agora. Nada foi estornado.' }); return;
  }
  if (!av?.pode) {
    const status = av?.motivo === 'so_dono_ou_romualdo' ? 403 : 409;
    res.status(status).json({ error: MOTIVOS[av?.motivo] || 'Reembolso não permitido.', motivo: av?.motivo || null }); return;
  }

  // RESERVA antes do estorno: o carimbo entra primeiro (só se ainda estiver vazio). Dois cliques, ou o dono e o
  // Romualdo ao mesmo tempo, não chegam os dois ao gateway — o Asaas não tem chave de idempotência como o MP.
  let reservada;
  try {
    reservada = await sb(`compras_produtos?id=eq.${compraId}&garantia_reembolso_em=is.null&select=id`, {
      method: 'PATCH', headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ garantia_reembolso_por: user.id, garantia_reembolso_em: new Date().toISOString(), garantia_motivo: motivo }),
    });
  } catch (e) {
    console.error('[garantia-produto] reserva falhou:', e?.message || e);
    res.status(503).json({ error: 'Não consegui registrar o pedido agora. Nada foi estornado.' }); return;
  }
  if (!reservada?.length) { res.status(409).json({ error: MOTIVOS.ja_reembolsada }); return; }
  const desfazer = () => sb(`compras_produtos?id=eq.${compraId}&garantia_reembolso_por=eq.${user.id}&select=id`, {
    method: 'PATCH', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ garantia_reembolso_por: null, garantia_reembolso_em: null, garantia_motivo: null }),
  }).catch((e) => console.error('[garantia-produto] reserva não desfeita (compra fica marcada sem estorno):', compraId, e?.message || e));

  const nomeGw = av.gateway === 'asaas' ? 'Asaas' : 'Mercado Pago';
  let r;
  try {
    r = av.gateway === 'asaas' ? await estornarAsaas(av.pagamento) : await estornarMp(av.pagamento, compraId);
  } catch (e) {
    // Sem resposta: o estorno PODE ter acontecido. Mantém a reserva (não deixa clicar de novo às cegas).
    console.error(`[garantia-produto] ${nomeGw} sem resposta:`, compraId, e?.message || e);
    res.status(502).json({ error: `O ${nomeGw} não respondeu. Confira no painel dele: se o estorno não aparecer, peça para liberar a compra de novo.` }); return;
  }
  if (!r.ok) {
    console.error(`[garantia-produto] ${nomeGw} recusou:`, compraId, r.detalhe);
    await desfazer();
    res.status(502).json({ error: `O ${nomeGw} recusou o estorno (${r.detalhe}). Nada foi devolvido.` }); return;
  }
  res.status(200).json({ ok: true, gateway: av.gateway, reembolso_id: r.id, valor: av.valor });
}

// Mercado Pago: estorno integral; a chave de idempotência é a compra.
async function estornarMp(pagamento, compraId) {
  if (!MP_TOKEN) return { ok: false, detalhe: 'MP_ACCESS_TOKEN ausente' };
  const r = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(pagamento)}/refunds`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${MP_TOKEN}`, 'Content-Type': 'application/json', 'X-Idempotency-Key': `garantia-${compraId}` },
    body: '{}', signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => null);
  return r.ok && j?.id ? { ok: true, id: j.id } : { ok: false, detalhe: j?.message || `HTTP ${r.status}` };
}

// Asaas: cartão parcelado é um PARCELAMENTO (várias cobranças) — estorna o parcelamento inteiro; à vista, a cobrança.
// O webhook do Asaas (PAYMENT_REFUNDED → estornar_compra_produto) tira o acesso, inclusive no parcelado.
async function estornarAsaas(pagamento) {
  if (!ASAAS_KEY) return { ok: false, detalhe: 'ASAAS_API_KEY ausente' };
  const h = { 'Content-Type': 'application/json', access_token: ASAAS_KEY };
  const g = await fetch(`${ASAAS_URL}/payments/${encodeURIComponent(pagamento)}`, { headers: h, signal: AbortSignal.timeout(15000) });
  const pag = await g.json().catch(() => null);
  if (!g.ok || !pag?.id) return { ok: false, detalhe: pag?.errors?.[0]?.description || `consulta HTTP ${g.status}` };
  const alvo = pag.installment ? `/installments/${encodeURIComponent(pag.installment)}/refund` : `/payments/${encodeURIComponent(pag.id)}/refund`;
  const r = await fetch(`${ASAAS_URL}${alvo}`, { method: 'POST', headers: h, body: '{}', signal: AbortSignal.timeout(20000) });
  const j = await r.json().catch(() => null);
  return r.ok ? { ok: true, id: j?.id || pag.installment || pag.id } : { ok: false, detalhe: j?.errors?.[0]?.description || `HTTP ${r.status}` };
}
