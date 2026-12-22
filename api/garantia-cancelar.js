/**
 * POST /api/garantia-cancelar — botão único de cancelamento no perfil do cliente.
 *
 * Regra (CDC art. 49 — direito de arrependimento):
 *  - DENTRO de 7 dias da 1ª assinatura (perfis.plano_pago_em): cancela a recorrência,
 *    rebaixa para explorador NA HORA, zera a âncora e registra um pedido de reembolso
 *    100% (reembolsos_garantia). O estorno é conferido/executado pelo admin no painel
 *    do gateway (registro auditável aqui) — o cliente recebe confirmação por e-mail.
 *  - APÓS 7 dias: só cancela a RENOVAÇÃO (para futuras cobranças). O acesso segue até o
 *    fim do período já pago; sem reembolso.
 *
 * O mesmo botão serve os dois casos — o texto muda no front conforme a janela.
 *
 * TRILHA VEÍCULOS (20/10, body `{ trilha: 'veiculos' }`): mesma regra, âncora própria
 * (`perfis.veiculos_pago_em`, início do período contratado). Mexe SÓ no mandato de Veículos e no
 * `acesso_veiculos_ate` — o plano principal fica intacto. A garantia é uma vez por CPF POR TRILHA.
 * COMBO pelo botão principal: o reembolso encerra também o acesso a veículos (vinha no mesmo pagamento).
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

import { getUser } from './_auth.js';
import { enviarEmail } from './_email.js';
import { hashCpf, cpfDoRegistro } from './_cpf.js';
import { alertarErro } from './_error-alert.js';
import { mesesDeCompraVigentes } from './_webhook-core.js';
import { planoDaAssinaturaAsaas } from './_recorrencia-unica.js';
import { pedidoRepetido, CORPO_REPETIDO } from './_pedido-unico.js';

const SB_URL = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
const SB_KEY = (process.env.SUPABASE_SERVICE_KEY || '').trim();
const MP_URL = 'https://api.mercadopago.com';
const MP_TOKEN = (process.env.MP_ACCESS_TOKEN || '').trim();
const ASAAS_URL = process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
const ASAAS_KEY = (process.env.ASAAS_API_KEY || '').trim();
const EMAIL_FROM = process.env.EMAIL_FROM || 'BidPro Brasil <nao-responda@bidprobrasil.com.br>';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim();

const PAGANTES = ['top2', 'assessorado', 'clube', 'top2_anual', 'assessorado_anual', 'clube_anual'];
const JANELA_MS = 7 * 24 * 3600 * 1000;

function sb(path, opts = {}) {
  return fetch(`${SB_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}

// Cancela a assinatura recorrente do MP. A fonte AUTORITATIVA do preapproval é a busca
// por payer_email FILTRADA pelo external_reference `${userId}|plano` (escopo garantido,
// sem risco de cancelar de homônimo). Somamos os ids candidatos do perfil
// (mp_preapproval_id atual; mp_id legado, que já guardou o preapproval antes da coluna
// dedicada — bug bounty #4) — um id que não seja preapproval só devolve 404 (inócuo).
// `candidatos` = ids de preapproval do perfil. ACEITA string OU array: a chamada passava
// `perfil.mp_id` (uma STRING) e o `for...of` iterava CARACTERE A CARACTERE — o loop abaixo
// tentava cancelar /preapproval/<letra> e a assinatura real nunca era cancelada por esse
// caminho (achado do bug bounty 02/08). O `mp_preapproval_id`, que é o id da recorrência,
// nem era passado: o perfil o usava só para descobrir o gateway.
async function cancelarMP(candidatos, email, userId, trilha = 'principal') {
  const out = { n: 0, combo: false };
  if (!MP_TOKEN) return out;
  const lista = Array.isArray(candidatos) ? candidatos : (candidatos ? [candidatos] : []);
  const ids = new Set();
  try {
    if (email && userId) {
      const r = await fetch(`${MP_URL}/preapproval/search?payer_email=${encodeURIComponent(email)}&status=authorized`, { headers: { Authorization: `Bearer ${MP_TOKEN}` } });
      const d = await r.json().catch(() => null);
      for (const p of (d?.results || [])) {
        // Cada trilha cancela só o próprio mandato (20/10): principal nunca leva o de Veículos, e vice-versa.
        const [uid, plano = ''] = String(p.external_reference || '').split('|');
        if (uid !== userId || !p.id || /^veiculos/.test(plano) !== (trilha === 'veiculos')) continue;
        ids.add(String(p.id));
        if (/^combo/.test(plano)) out.combo = true;
        if (/_anual$/.test(plano)) out.anual = true;
      }
    }
  } catch (e) { console.warn('[garantia-cancelar] busca de mandatos no MP falhou:', e?.message || e); } // segue com os candidatos do perfil
  // Os ids do PERFIL são do plano principal — nunca entram no cancelamento de Veículos.
  if (trilha !== 'veiculos') for (const c of lista) if (c) ids.add(String(c));
  let cancelados = 0;
  for (const id of ids) {
    try {
      const pr = await fetch(`${MP_URL}/preapproval/${id}`, { method: 'PUT', headers: { Authorization: `Bearer ${MP_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'cancelled' }) });
      if (pr.ok) cancelados++;
    } catch { /* best-effort por id */ }
  }
  out.n = cancelados;
  return out;
}

// Cancela a assinatura recorrente do Asaas (por customer do e-mail).
// Cancela pelo customer id do PRÓPRIO usuário (perfil.asaas_id), não por e-mail —
// e-mail pode ter duplicata/homônimo no Asaas e cancelaria assinatura de terceiro.
async function cancelarAsaas(customerId, trilha = 'principal') {
  const out = { n: 0, combo: false };
  if (!ASAAS_KEY || !customerId) return out;
  try {
    const sr = await fetch(`${ASAAS_URL}/subscriptions?customer=${encodeURIComponent(customerId)}&status=ACTIVE`, { headers: { access_token: ASAAS_KEY } });
    const subs = ((await sr.json().catch(() => null))?.data || []).filter((x) => /^veiculos/.test(planoDaAssinaturaAsaas(x)) === (trilha === 'veiculos'));
    for (const s of subs) {
      const dr = await fetch(`${ASAAS_URL}/subscriptions/${s.id}`, { method: 'DELETE', headers: { access_token: ASAAS_KEY } });
      if (dr.ok) { out.n++; if (/^combo/.test(planoDaAssinaturaAsaas(s))) out.combo = true; if (/_anual$/.test(planoDaAssinaturaAsaas(s))) out.anual = true; }
    }
    return out;
  } catch (e) { console.warn('[garantia-cancelar] cancelamento no Asaas falhou:', e?.message || e); return out; }
}

// Garantia é UMA VEZ POR CPF por trilha: impede o loop assinar→reembolsar→assinar (inclusive recriando
// conta com o mesmo CPF). Sem CPF apurável → não bloqueia o cancelamento (só não reembolsa 2×).
async function garantiaDoCpf(perfil, trilha) {
  try {
    const cpf = await cpfDoRegistro(perfil);
    const cpfHash = cpf ? await hashCpf(cpf) : null;
    if (!cpfHash) return { cpfHash: null, jaUsou: false };
    const filtro = trilha === 'veiculos' ? 'plano=eq.veiculos' : 'plano=neq.veiculos';
    const [ja] = await (await sb(`reembolsos_garantia?cpf_hash=eq.${encodeURIComponent(cpfHash)}&${filtro}&select=id&limit=1`)).json().catch(() => []);
    return { cpfHash, jaUsou: !!ja };
  } catch (e) { console.warn('[garantia-cancelar] apuração do CPF falhou:', e?.message || e); return { cpfHash: null, jaUsou: false }; }
}

// Anual À VISTA (21/10, bug bounty): não há mandato para cancelar — o que existe é o pagamento único dos últimos
// 7 dias, com o plano pago no metadata (mp-checkout). Sem isto o Veículos anual negava a garantia do CDC ("não
// achamos uma assinatura") e o Combo anual reembolsava sem tirar os veículos. Leitura que falha = null (segue o
// caminho do mandato, como antes).
async function planoAnualVistaRecente(userId) {
  try {
    const desde = new Date(Date.now() - JANELA_MS).toISOString();
    const r = await sb(`mp_pagamentos?user_id=eq.${userId}&status=eq.approved&criado_em=gte.${desde}&dados_mp->metadata->>proposito=eq.plano_anual&select=plano:dados_mp->metadata->>plano&order=criado_em.desc&limit=1`);
    if (!r.ok) { console.warn('[garantia-cancelar] anual à vista ilegível', r.status); return null; }
    const [pg] = await r.json().catch(() => []);
    return pg ? (pg.plano || 'top2') : null;
  } catch (e) { console.warn('[garantia-cancelar] anual à vista:', e?.message || e); return null; }
}

async function precoDe(planoKey, anual = false) {
  try {
    const [pc] = await (await sb(`planos_config?plano_key=eq.${encodeURIComponent(planoKey)}&select=preco,preco_anual&limit=1`)).json();
    return anual ? (pc?.preco_anual ?? pc?.preco ?? null) : (pc?.preco ?? null);
  } catch { return null; } // padrao-ok: valor só de referência para o admin conferir o estorno
}

// ── Trilha Veículos ───────────────────────────────────────────────────────────────────────────
async function garantiaVeiculos({ user, email, res }) {
  const rP = await sb(`perfis?id=eq.${user.id}&select=nome,cpf,cpf_enc,asaas_id,acesso_veiculos_ate,veiculos_pago_em`).catch(() => null);
  if (!rP?.ok) { res.status(503).json({ error: 'Não consegui ler o seu plano agora. Nada foi cancelado — tente de novo em instantes.' }); return; }
  const [perfil] = await rP.json().catch(() => []);
  if (!perfil) { res.status(404).json({ error: 'Perfil não encontrado' }); return; }
  if (!(perfil.acesso_veiculos_ate && new Date(perfil.acesso_veiculos_ate).getTime() > Date.now())) {
    res.status(200).json({ ok: true, semAssinatura: true, msg: 'Não há plano Leilão de Veículos ativo para cancelar.' }); return;
  }
  const dentro7 = !!perfil.veiculos_pago_em && (Date.now() - new Date(perfil.veiculos_pago_em).getTime() <= JANELA_MS);
  const { cpfHash, jaUsou } = await garantiaDoCpf(perfil, 'veiculos');
  const mp = await cancelarMP([], email, user.id, 'veiculos');
  const asaas = await cancelarAsaas(perfil.asaas_id, 'veiculos');
  const cancelados = mp.n + asaas.n;
  let jaCancelado = false;
  if (!cancelados) {
    const rEsp = await sb(`mp_assinaturas?user_id=eq.${user.id}&plano_key=like.veiculos*&select=status`).catch(() => null);
    const esp = rEsp?.ok ? await rEsp.json().catch(() => null) : null;
    jaCancelado = Array.isArray(esp) && esp.some((a) => a.status === 'cancelled') && !esp.some((a) => a.status === 'authorized');
  }
  // Nenhum mandato SÓ de Veículos e nada cancelado antes: o acesso vem do Combo (botão do plano principal).
  const anualVista = !cancelados && !jaCancelado ? await planoAnualVistaRecente(user.id) : null;
  if (!cancelados && !jaCancelado && anualVista !== 'veiculos') {
    res.status(200).json({ ok: true, semAssinatura: true, cancelados: 0, msg: 'Não achamos uma assinatura só do Leilão de Veículos. Se você tem o Combo, o cancelamento é o do plano principal.' });
    return;
  }
  if (dentro7 && !jaUsou) {
    const r = await sb(`perfis?id=eq.${user.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ acesso_veiculos_ate: new Date().toISOString(), veiculos_pago_em: null }) }).catch(() => null);
    const confirmado = !!r?.ok && ((await r.json().catch(() => [])) || []).length > 0;
    if (!confirmado) alertarErro({ rota: '/api/garantia-cancelar', erro: 'Reembolso de Veículos decidido mas o acesso NÃO foi encerrado — encerrar manualmente (perfis.acesso_veiculos_ate).', extra: { user_id: user.id, http_status: r?.status ?? null } });
    const valorRef = await precoDe('veiculos', mp.anual || asaas.anual || anualVista === 'veiculos');
    const gateway = mp.n || anualVista ? 'mercadopago' : asaas.n ? 'asaas' : 'desconhecido';
    const rReg = await sb('reembolsos_garantia', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ user_id: user.id, nome: perfil.nome || null, email, plano: 'veiculos', valor_ref: valorRef, gateway, status: 'solicitado', motivo: 'Garantia de 7 dias (CDC art. 49) — Leilão de Veículos', cpf_hash: cpfHash, rebaixamento_confirmado: confirmado }) }).catch(() => null);
    if (!rReg?.ok) alertarErro({ rota: '/api/garantia-cancelar', erro: 'Pedido de reembolso de Veículos NÃO registrado — estornar manualmente.', extra: { user_id: user.id, email, valorRef, http_status: rReg?.status ?? null } });
    try {
      if (email) await enviarEmail({ from: EMAIL_FROM, to: email, subject: 'Leilão de Veículos cancelado — reembolso em processamento', html: `<p>Olá${perfil.nome ? ', ' + perfil.nome : ''}!</p><p>Confirmamos o <strong>cancelamento do plano Leilão de Veículos</strong> dentro da <strong>garantia de 7 dias</strong>. O reembolso de 100% está em processamento e cai no mesmo meio de pagamento em alguns dias úteis.</p><p>Seus outros planos não foram alterados.</p>` });
      if (ADMIN_EMAIL) await enviarEmail({ from: EMAIL_FROM, to: ADMIN_EMAIL, subject: `Reembolso garantia 7 dias (Veículos) — ${perfil.nome || email}`, html: `<p>Processar estorno no ${gateway}:</p><ul><li>Cliente: ${perfil.nome || '—'} (${email || '—'})</li><li>Plano: Leilão de Veículos${valorRef ? ` — R$ ${Number(valorRef).toFixed(2)}` : ''}</li><li>Assinaturas canceladas: ${cancelados}</li></ul>` });
    } catch (e) { console.warn('[garantia-cancelar] e-mail (veículos):', e?.message || e); }
    res.status(200).json({ ok: true, reembolso: true, dentro7: true, cancelados, msg: 'Plano Leilão de Veículos cancelado. Reembolso de 100% em processamento.' });
    return;
  }
  res.status(200).json({
    ok: true, reembolso: false, dentro7, garantiaJaUsada: jaUsou, cancelados, renovacaoCancelada: true, jaCancelado,
    msg: jaUsou
      ? 'Renovação cancelada. A garantia de 7 dias do Leilão de Veículos já foi usada com este CPF; o acesso segue até o fim do período pago.'
      : 'Renovação do Leilão de Veículos cancelada. O acesso segue até o fim do período já pago.',
  });
}

export default async function handler(req, res) {
  if (await pedidoRepetido(req, 'garantia-cancelar')) { res.status(409).json(CORPO_REPETIDO); return; } // comando repetido pela rede/navegador (30/10)
  if (req.method !== 'POST') { res.status(405).json({ error: 'Método não permitido' }); return; }
  if (!SB_URL || !SB_KEY) { res.status(500).json({ error: 'Supabase não configurado' }); return; }

  const user = await getUser(req);
  if (!user?.id) { res.status(401).json({ error: 'Não autenticado' }); return; }
  const email = user.email || null;
  let corpo = req.body;
  if (typeof corpo === 'string') { try { corpo = JSON.parse(corpo); } catch { corpo = {}; } } // padrao-ok: corpo inválido = trilha principal (o padrão de antes)
  if (corpo?.trilha === 'veiculos') { await garantiaVeiculos({ user, email, res }); return; }

  const [perfil] = await (await sb(`perfis?id=eq.${user.id}&select=role,role_anterior,plano_pago_em,plano_ciclo,plano_vencimento,mp_id,mp_preapproval_id,asaas_id,nome,cpf,cpf_enc`)).json().catch(() => []);
  if (!perfil) { res.status(404).json({ error: 'Perfil não encontrado' }); return; }

  const rolePagante = PAGANTES.includes(perfil.role) ? perfil.role : (PAGANTES.includes(perfil.role_anterior) ? perfil.role_anterior : null);
  if (!rolePagante) { res.status(200).json({ ok: true, semAssinatura: true, msg: 'Não há assinatura paga ativa para cancelar.' }); return; }

  const gateway = (perfil.mp_id || perfil.mp_preapproval_id) ? 'mercadopago' : perfil.asaas_id ? 'asaas' : 'desconhecido';
  const dentro7 = perfil.plano_pago_em && (Date.now() - new Date(perfil.plano_pago_em).getTime() <= JANELA_MS);

  // Garantia é UMA VEZ POR CPF: apura o hash do CPF do cliente e verifica se esse CPF
  // já exerceu a garantia antes (impede o loop assinar→reembolsar→assinar→reembolsar,
  // inclusive recriando conta com o mesmo CPF).
  const { cpfHash, jaUsou: jaUsouGarantia } = await garantiaDoCpf(perfil, 'principal');
  const podeReembolso = dentro7 && !jaUsouGarantia;

  // 1) Cancela a recorrência nos gateways (best-effort nos dois).
  // Passa os DOIS ids do perfil (mp_preapproval_id é o da recorrência; mp_id é legado) —
  // antes só o mp_id ia, e como string, o que inutilizava o fallback.
  const mpRes = await cancelarMP([perfil.mp_preapproval_id, perfil.mp_id], email, user.id);
  const asaasRes = await cancelarAsaas(perfil.asaas_id);
  const cancelados = mpRes.n + asaasRes.n;
  const anualVista = cancelados === 0 ? await planoAnualVistaRecente(user.id) : null;
  const combo = mpRes.combo || asaasRes.combo || anualVista === 'combo'; // o Combo pagou Pro + Veículos juntos
  // O usuário precisa saber quando NÓS não conseguimos cancelar no gateway: dizer
  // "cancelada" sem ter cancelado é o pior resultado possível (ele para de acompanhar e
  // segue sendo cobrado). `cancelados === 0` com gateway conhecido = falha real.
  // JÁ CANCELADO NÃO É FALHA (01/10, Marcos): o 2º clique em "cancelar" não acha mandato
  // `authorized` (o 1º já cancelou), o PUT no mp_id dá 404 — `mp_id` é o PAYER id, não o da
  // recorrência — e o admin recebia "⚠️ Cancelamento NÃO confirmado", com o cliente lendo que
  // não deu certo. O espelho `mp_assinaturas` (gravado pelo webhook e pela reconciliação) diz
  // a verdade: nenhum mandato authorized e ao menos um cancelled = a renovação já está parada.
  let jaCancelado = false;
  if (cancelados === 0 && gateway === 'mercadopago') {
    const rEsp = await sb(`mp_assinaturas?user_id=eq.${user.id}&select=status`).catch(() => null);
    const esp = rEsp?.ok ? await rEsp.json().catch(() => null) : null;
    if (Array.isArray(esp)) {
      jaCancelado = esp.some((a) => a.status === 'cancelled') && !esp.some((a) => a.status === 'authorized');
    } else {
      console.error('[garantia-cancelar] espelho mp_assinaturas ilegível', rEsp?.status, '— trato como falha');
    }
  }
  // Anual à vista não tem recorrência: nada a cancelar não é falha.
  const falhouNoGateway = cancelados === 0 && gateway !== 'desconhecido' && !jaCancelado && !anualVista;

  if (podeReembolso) {
    // 2) Rebaixa AGORA + zera a âncora (a garantia foi exercida). Limpa também a âncora de
    //    ciclo anual (M2 — simetria com processarVencido) para não deixar plano_ciclo='anual'
    //    órfão que marcar-posse/reconciliar leriam como "Pro anual vigente".
    // O reembolso de 100% já foi decidido (podeReembolso) — dinheiro sai de qualquer forma.
    // Se ESTE rebaixamento falhar (rede/timeout/PostgREST), o cliente reembolsado continuaria
    // com role pago para sempre, sem NADA detectar (bug bounty 03/09; simetria com
    // processarVencido em _webhook-core.js, que resolve o mesmo risco lançando erro para o
    // webhook reentregar — aqui não há reentrega, então a rede de segurança é alertar +
    // marcar a linha para o admin resolver manualmente).
    // Meses ganhos numa compra de curso (22/12, PPA7D) não são desta assinatura: o reembolso dela não os leva.
    const mesesDoCurso = mesesDeCompraVigentes(perfil);
    const rDowngrade = await sb(`perfis?id=eq.${user.id}`, {
      method: 'PATCH', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ ...(mesesDoCurso ? { plano_ciclo: 'cortesia' } : { role: 'explorador', role_anterior: null, plano_pago_em: null, plano_ciclo: null, plano_vencimento: null }), ciclo_agendado: null,
        ...(combo ? { acesso_veiculos_ate: new Date().toISOString(), veiculos_pago_em: null } : {}) }),
    }).catch(() => null);
    const rebaixamentoConfirmado = !!rDowngrade && rDowngrade.ok;
    if (!rebaixamentoConfirmado) {
      alertarErro({
        rota: '/api/garantia-cancelar',
        erro: `Rebaixamento a explorador FALHOU após reembolso de 100% já decidido — cliente pode continuar com role pago (${rolePagante}) sem ter pago por isso. Resolver manualmente.`,
        extra: { user_id: user.id, role: rolePagante, http_status: rDowngrade?.status ?? null },
      });
    }

    // 2.1) Cancela os contratos de assessoria VIVOS do usuário — senão o gate de "1
    //      assessoria por vez" (assessoria-status) veria o contrato eternamente e travaria
    //      a recontratação para sempre, já que nunca haverá arremate (bug bounty #7).
    if (/^assessorado/.test(rolePagante)) {
      const emailFiltro = email ? `,assinante_email.eq.${encodeURIComponent(String(email).toLowerCase())}` : '';
      await sb(`contratos_link?or=(criado_por.eq.${user.id}${emailFiltro})&plano_key=eq.assessorado&status=in.(aguardando,aguardando_assinatura,assinado)`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'cancelado' }),
      }).catch(() => {});
    }

    // valor de referência do plano (para o admin conferir o estorno)
    // O CICLO vem de plano_ciclo (M1) — o `role` é sempre BASE (top2), então /_anual$/ no role dava
    // sempre false e gravava o valor MENSAL no reembolso de quem pagou o ANUAL. Combo: role é top2,
    // mas o pago foi o preço do Combo.
    const valorRef = await precoDe(combo ? 'combo' : rolePagante.replace(/_anual$/, ''), /anual/i.test(perfil?.plano_ciclo || ''));

    // 3) Registra o pedido de reembolso (canal auditável p/ o admin executar o estorno).
    await sb('reembolsos_garantia', {
      method: 'POST', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ user_id: user.id, nome: perfil.nome || null, email, plano: combo ? 'combo' : rolePagante, valor_ref: valorRef, gateway, status: 'solicitado', motivo: 'Garantia de 7 dias (CDC art. 49)', cpf_hash: cpfHash, rebaixamento_confirmado: rebaixamentoConfirmado }),
    }).catch(() => {});

    // 4) E-mails (cliente + admin). Não bloqueiam a resposta.
    try {
      if (email) await enviarEmail({ from: EMAIL_FROM, to: email, subject: 'Cancelamento confirmado e reembolso em processamento — BidPro Brasil', html: `<p>Olá${perfil.nome ? ', ' + perfil.nome : ''}!</p><p>Confirmamos o <strong>cancelamento da sua assinatura</strong> dentro da <strong>garantia de 7 dias</strong>. O reembolso de 100% do valor pago está em processamento e cai no mesmo meio de pagamento em alguns dias úteis.</p><p>Seu acesso voltou ao plano Explorador. Obrigado por testar o BidPro Brasil.</p>` });
      if (ADMIN_EMAIL) await enviarEmail({ from: EMAIL_FROM, to: ADMIN_EMAIL, subject: `Reembolso garantia 7 dias — ${perfil.nome || email}`, html: `<p>Processar estorno no ${gateway}:</p><ul><li>Cliente: ${perfil.nome || '—'} (${email || '—'})</li><li>Plano: ${rolePagante}${valorRef ? ` — R$ ${Number(valorRef).toFixed(2)}` : ''}</li><li>Assinaturas canceladas no gateway: ${cancelados}</li></ul><p>Registrado em Admin → Prestação de contas → Reembolsos.</p>` });
    } catch { /* não bloqueia */ }

    res.status(200).json({
      ok: true, reembolso: true, dentro7: true, cancelados, falhouNoGateway,
      msg: falhouNoGateway
        ? 'Seu acesso foi encerrado e o reembolso de 100% está em processamento. Não conseguimos confirmar o cancelamento da cobrança no gateway — nossa equipe foi avisada e vai concluir; se aparecer uma nova cobrança, fale com a gente.'
        : 'Assinatura cancelada. Reembolso de 100% em processamento.',
    });
    return;
  }

  // Após 7 dias OU garantia já usada por este CPF: só cancela a renovação; acesso segue
  // até o fim do período pago; sem novo reembolso.
  const msgFim = jaUsouGarantia
    ? 'Renovação cancelada. A garantia de 7 dias já foi utilizada com este CPF, então não há novo reembolso; seu acesso continua até o fim do período já pago.'
    : 'Renovação cancelada. Seu acesso continua até o fim do período já pago.';
  // A mensagem promete "nossa equipe foi avisada" — então avisa de verdade. (No caminho com
  // reembolso o e-mail ao admin já sai acima, com o contador de assinaturas canceladas.)
  if (falhouNoGateway && ADMIN_EMAIL) {
    await enviarEmail({
      from: EMAIL_FROM, to: ADMIN_EMAIL,
      subject: `⚠️ Cancelamento NÃO confirmado no gateway — ${perfil.nome || email || user.id}`,
      html: `<p>O cliente pediu o cancelamento e o gateway <strong>${gateway}</strong> não confirmou nenhuma assinatura cancelada.</p>
             <ul><li>Cliente: ${perfil.nome || '—'} (${email || '—'})</li><li>Plano: ${rolePagante}</li>
             <li>mp_preapproval_id: ${perfil.mp_preapproval_id || '—'} · mp_id: ${perfil.mp_id || '—'} · asaas_id: ${perfil.asaas_id || '—'}</li></ul>
             <p><strong>Cancele manualmente no painel do gateway</strong> — senão o cliente segue sendo cobrado.</p>`,
      meta: { tipo: 'sistema' },
    }).catch(() => {});
  }
  res.status(200).json({
    ok: true, reembolso: false, dentro7, garantiaJaUsada: jaUsouGarantia, cancelados,
    renovacaoCancelada: cancelados > 0 || jaCancelado, jaCancelado, falhouNoGateway,
    msg: falhouNoGateway
      ? 'Registramos o seu pedido, mas NÃO conseguimos confirmar o cancelamento da cobrança no gateway. Nossa equipe foi avisada e vai concluir — se aparecer uma nova cobrança, fale com a gente.'
      : msgFim,
  });
}
