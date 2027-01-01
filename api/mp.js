/**
 * POST /api/mp
 * Gateway Mercado Pago — Checkout Pro, Assinaturas e Saques.
 *
 * Actions:
 *  criar_preferencia  — pagamento avulso (assessorado, matrícula, etc.)
 *  criar_assinatura   — assinatura recorrente (clube 5k/mês)
 *  verificar          — checa status de pagamento ou assinatura
 *  cancelar_assinatura
 *  status_assinatura
 */

// runtime Node desde 24/09: o SDK oficial do MP (api/_mp-sdk.js) usa `crypto`/`process`, que o edge não tem.
export const config = { runtime: 'nodejs', maxDuration: 30 };

import { getUser } from './_auth.js';
import { iniciarCheckoutMeta } from './_meta-produto.js';
import { mpSdk } from './_mp-sdk.js';
import { auditLogAte } from './_audit.js';
import { urlWebhookMp } from './_mp-webhook-url.js';
import { podeContratarAssessoria } from './_assessoria.js';
import { cpfDoRegistro } from './_cpf.js';
import { deveAncorarGarantia } from './_ancora-cdc.js';
import { logAtividade } from './_atividade.js';
import { pedidoRepetido, CORPO_REPETIDO } from './_pedido-unico.js';

const MP_URL    = 'https://api.mercadopago.com';
const TOKEN     = (process.env.MP_ACCESS_TOKEN || '').trim();
const BASE_URL  = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';
const WEBHOOK   = urlWebhookMp();

// ─── Helpers ─────────────────────────────────────────────────────────────────

// idemKey determinística (mesmo padrão de api/mp-checkout.js): um retry do MESMO pedido
// (timeout de rede, duplo clique) reaproveita o recurso já criado no MP em vez de gerar
// um segundo — crypto.randomUUID() a cada chamada derrotava a própria idempotência.
// deviceId (21/09): fingerprint do dispositivo pro motor antifraude do MP — só se aplica
// ao Checkout Transparente (cobramos direto, sem o cliente passar pela página do MP); nos
// fluxos hospedados (Checkout Pro) é a própria página deles que já coleta isso.
async function mpPost(path, body, idemKey, deviceId) {
  // Criar LINK de pagamento e ASSINATURA vão pelo SDK oficial (24/09, qualidade MP) — mesma chave de
  // idempotência, mesmo device ID, mesmo corpo; erro volta como Error com a mesma mensagem.
  if (path === '/checkout/preferences') return mpSdk.criarPreferencia(body, { idempotencyKey: idemKey || crypto.randomUUID() });
  if (path === '/preapproval') return mpSdk.criarAssinatura(body, { idempotencyKey: idemKey || crypto.randomUUID(), deviceId });
  const res = await fetch(`${MP_URL}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json',
      'X-Idempotency-Key': idemKey || crypto.randomUUID(),
      ...(deviceId ? { 'X-meli-session-id': deviceId } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) {
    const msg = data.message || data.cause?.[0]?.description || JSON.stringify(data.cause || data);
    throw new Error(msg);
  }
  return data;
}

async function mpGet(path) {
  const res = await fetch(`${MP_URL}${path}`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Erro MP');
  return data;
}

async function mpPut(path, body) {
  const res = await fetch(`${MP_URL}${path}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || 'Erro MP');
  return data;
}

// ─── Ativação inline (Edge) ─────────────────────────────────────────────────────
// O webhook do MP nem sempre dispara/chega a tempo (config do painel, latência).
// No fluxo transparente o cliente fica autenticado aqui, então ativamos o role na
// hora via PostgREST — mesma semântica de ativarPlanoDireto (_webhook-core.js), mas
// sem arrastar deps Node para o bundle Edge. O TIER mora em `role`; NÃO
// gravar em `plano` (check constraint gratuito|analista|gestor). Idempotente.
const SB_URL = (process.env.VITE_SUPABASE_URL || '').trim();
const SB_KEY = (process.env.SUPABASE_SERVICE_KEY || '').trim();

// Escada anti-flip (espelho de roleAposPagamento em _webhook-core.js, sem arrastar
// deps Node p/ o bundle Edge): pagamento só SOBE o role — a renovação do Pro não
// pode rebaixar um assessorado/clube, e papéis de equipe nunca são sobrescritos.
const RANK_PLANO = { explorador: 0, top2: 1, top2_anual: 1, assessorado: 2, assessorado_anual: 2, clube: 3, clube_anual: 3 };

const escadaSobe = (roleAtual, planoPago) => {
  const a = RANK_PLANO[roleAtual], n = RANK_PLANO[planoPago];
  if (n == null) return roleAtual ?? planoPago;              // não mapeado → não mexe
  if (roleAtual != null && a == null) return roleAtual;      // papel de equipe → intocável
  return (a ?? -1) >= n ? roleAtual : planoPago;             // só sobe
};

async function ativarRoleInline(userId, planoKey, mpId) {
  if (!SB_URL || !SB_KEY || !userId || !planoKey) return { skipped: true };
  // Role sempre na BASE; o CICLO mora só em plano_ciclo (D5). Deriva o ciclo do sufixo.
  const planoBaseKey = String(planoKey).replace(/_anual$/, '');
  const ehAnual = /_anual$/.test(planoKey);
  let roleFinal = planoBaseKey;
  let jaAncorado = false;
  let temAncoraVenc = false;
  try {
    const at = await fetch(`${SB_URL}/rest/v1/perfis?id=eq.${userId}&select=role,role_anterior,inadimplente_desde,plano_pago_em,plano_vencimento`, {
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
    });
    const [perfil] = at.ok ? await at.json() : [];
    // Recuperação de inadimplência: restaura o role SUSPENSO (role_anterior pode ser
    // MAIOR que o plano pago — ex.: assessorado suspenso pagando a mensalidade do Pro),
    // igual ao ativarPlanoDireto do webhook. Fora dela, a escada só sobe (anti-flip).
    const candidato = (perfil?.role_anterior && perfil?.inadimplente_desde)
      ? escadaSobe(perfil.role_anterior, planoBaseKey)
      : planoBaseKey;
    roleFinal = escadaSobe(perfil?.role, candidato);
    // Regra única em `_ancora-cdc.js` (ver o comentário lá): `PAGANTES.includes(role)`
    // não é sinônimo de "já ancorado", e tratá-lo como tal negava o reembolso de 7 dias
    // a quem virou pagante por um caminho que não gravou a âncora.
    jaAncorado = !(await deveAncorarGarantia(userId, mpId));
    temAncoraVenc = !!perfil?.plano_vencimento;
  } catch { /* sem leitura, segue com planoBaseKey (comportamento antigo) */ }
  // ANUAL: ancora a vigência de 12m na 1ª ativação (sem âncora ainda). Renovação real vem
  // pelo webhook (ativarPlanoDireto com cobrança). Ver P1.2 (não esticar sem pagamento).
  const vencAnual = (ehAnual && !temAncoraVenc)
    ? (() => { const d = new Date(); d.setMonth(d.getMonth() + 12); return d.toISOString(); })()
    : null;
  const res = await fetch(`${SB_URL}/rest/v1/perfis?id=eq.${userId}`, {
    method: 'PATCH',
    headers: {
      apikey:          SB_KEY,
      Authorization:   `Bearer ${SB_KEY}`,
      'Content-Type':  'application/json',
      Prefer:          'return=minimal',
    },
    // Grava o preapproval id em COLUNA DEDICADA (mp_preapproval_id) — NÃO em mp_id, que é o
    // customer id usado pelo webhook (buscarCliente) para achar o perfil. Sem essa separação,
    // processarConfirmado sobrescrevia o preapproval com o customer e o cancelamento quebrava
    // (bug bounty #4). A âncora dos 7 dias (plano_pago_em) só é gravada na 1ª ativação. O
    // plano_ciclo vem do sufixo do planoKey (NÃO cravar 'mensal' — quebraria um anual — P1.3).
    body: JSON.stringify({ role: roleFinal, inadimplente_desde: null, role_anterior: null,
      ...(mpId ? { mp_preapproval_id: String(mpId), plano_ciclo: ehAnual ? 'anual' : 'mensal',
        ...(vencAnual ? { plano_vencimento: vencAnual } : {}),
        ...(jaAncorado ? {} : { plano_pago_em: new Date().toISOString() }) } : {}) }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`ativarRoleInline falhou (${res.status}): ${txt}`);
  }
  // Registra o preço contratado (para a renovação cobrar o valor vigente).
  try {
    await fetch(`${SB_URL}/rest/v1/rpc/registrar_preco_contratado`, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_user_id: userId, p_plano_key: planoBaseKey }),
    });
  } catch (_) { /* preço é best-effort; não bloqueia a ativação */ }
  return { ok: true };
}

// ─── Configurações de plano ───────────────────────────────────────────────────

// Valores ESPELHAM o planos_config do admin (fonte da verdade — mesma tabela lida
// pelo front e pelo asaas.js). ATENÇÃO à semântica por tipo de cobrança:
//  - recorrente=true  → `valor` é o MENSAL cobrado todo mês (top2 = preço; clube =
//    preço total 60.000 ÷ 12 = 5.000/mês). NÃO usar o preço total aqui.
//  - recorrente=false → `valor` é o TOTAL da cobrança avulsa/parcelada
//    (assessorado 6.000 em 12×; variantes _vista = preço à vista do admin).
// Por causa dessa diferença (mensal × total), NÃO dá para ler o planos_config de
// forma ingênua (o clube cobraria 60.000/mês). Manter sincronizado com o admin.
// frequency/frequency_type: cadência do preapproval MP (default 1/months). O ANUAL é
// recorrente de 12 meses (frequency:12) → renova sozinho (regra c), sem cron de cobrança.
const PLANOS_CONFIG = {
  assessorado:       { nome: 'Assessoria Pós-Arrematação',  valor: 6000.00,  recorrente: false }, // 12× de R$ 500
  assessorado_vista: { nome: 'Assessoria (À Vista)',         valor: 5000.00,  recorrente: false },
  clube:             { nome: 'Leilão Club — Mensal',         valor: 5000.00,  recorrente: true, frequency: 1,  frequency_type: 'months' }, // 60.000 ÷ 12
  clube_vista:       { nome: 'Leilão Club (À Vista)',        valor: 48000.00, recorrente: false },
  top2:              { nome: 'Investidor Pro',               valor: 89.90,    recorrente: true, frequency: 1,  frequency_type: 'months' },
  top2_anual:        { nome: 'Investidor Pro (Anual)',       valor: 899.00,   recorrente: true, frequency: 12, frequency_type: 'months' },
  // 20/10 (decisão do dono): segunda TRILHA de assinatura — ver "DUAS TRILHAS" em _webhook-core.js.
  veiculos:          { foraDeVenda: true, nome: 'Leilão de Veículos',           valor: 29.90,    recorrente: true, frequency: 1,  frequency_type: 'months' },
  combo:             { foraDeVenda: true, nome: 'Combo Imóveis + Veículos',     valor: 99.90,    recorrente: true, frequency: 1,  frequency_type: 'months' },
  // 21/10 (dono): anual em todos os planos, mesmo desconto do Pro (10 meses pelo preço de 12) — preço do planos_config.
  veiculos_anual:    { foraDeVenda: true, nome: 'Leilão de Veículos (Anual)',   valor: 299.00,   recorrente: true, frequency: 12, frequency_type: 'months' },
  combo_anual:       { foraDeVenda: true, nome: 'Combo Imóveis + Veículos (Anual)', valor: 999.00, recorrente: true, frequency: 12, frequency_type: 'months' },
};

// Espelha os preços do admin (planos_config) respeitando mensal×total: clube.preco é
// o TOTAL anual → mensal = ÷12; preco_vista = à vista; assessorado/top2 diretos;
// top2_anual = preco_anual. Fallback = PLANOS_CONFIG hardcoded (nunca quebra pagamento).
let _precoCache = { at: 0, cfg: null };
async function carregarPrecos() {
  if (_precoCache.cfg && Date.now() - _precoCache.at < 60000) return _precoCache.cfg;
  const cfg = JSON.parse(JSON.stringify(PLANOS_CONFIG)); // fallback conhecido-bom
  try {
    if (SB_URL && SB_KEY) {
      const r = await fetch(`${SB_URL}/rest/v1/planos_config?select=plano_key,nome,preco,preco_vista,preco_anual,ativo`, {
        headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(6000),
      });
      if (r.ok) {
        const by = {}; for (const x of await r.json()) by[x.plano_key] = x;
        const num = v => (v == null || v === '' ? null : Number(v));
        const P = by.assessorado, C = by.clube, T = by.top2;
        if (num(P?.preco) != null)       { cfg.assessorado.valor = num(P.preco); if (P.nome) cfg.assessorado.nome = P.nome; }
        if (num(P?.preco_vista) != null)   cfg.assessorado_vista.valor = num(P.preco_vista);
        if (num(C?.preco) != null)       { cfg.clube.valor = num(C.preco) / 12; if (C.nome) cfg.clube.nome = C.nome + ' — Mensal'; } // total anual ÷ 12
        if (num(C?.preco_vista) != null)   cfg.clube_vista.valor = num(C.preco_vista);
        if (num(T?.preco) != null)       { cfg.top2.valor = num(T.preco); if (T.nome) cfg.top2.nome = T.nome; }
        if (num(T?.preco_anual) != null)   cfg.top2_anual.valor = num(T.preco_anual);
        for (const k of ['veiculos', 'combo']) {
          cfg[k].foraDeVenda = cfg[`${k}_anual`].foraDeVenda = by[k]?.ativo !== true;
          if (num(by[k]?.preco) > 0) { cfg[k].valor = num(by[k].preco); if (by[k].nome) cfg[k].nome = by[k].nome; }
          if (num(by[k]?.preco_anual) > 0) { cfg[`${k}_anual`].valor = num(by[k].preco_anual); if (by[k].nome) cfg[`${k}_anual`].nome = `${by[k].nome} (Anual)`; }
        }
      }
    }
  } catch { /* mantém o fallback hardcoded */ }
  _precoCache = { at: Date.now(), cfg };
  return cfg;
}

// PLANO ÚNICO (22/12, dono): o Investidor Pro inclui veículos. Venda nova de Veículos/Combo é recusada aqui, e não
// só na tela; religar é planos_config.ativo = true. Preço ilegível = fora de venda (fallback de PLANOS_CONFIG).
function recusarForaDeVenda(cfg) {
  if (cfg?.foraDeVenda) throw new Error('Este plano não é mais vendido: o Investidor Pro já inclui imóveis e veículos.');
}

// ─── Handlers ────────────────────────────────────────────────────────────────

/**
 * Cria preferência de pagamento (Checkout Pro).
 * Suporta pagamento misto (usuário divide PIX + cartão diretamente no MP).
 * Para split (ex: 2k PIX + 3k cartão), cria 2 preferências vinculadas.
 */
async function criarPreferencia({ plano: planoKey, email, nome, cpf, userId, parcelas = null, split = null }) {
  const cfg = (await carregarPrecos())[planoKey];
  if (!cfg) throw new Error(`Plano inválido: ${planoKey}`);
  recusarForaDeVenda(cfg);

  // Split de pagamento: [{ metodo, valor }]
  if (split && split.length > 1) {
    const prefs = await Promise.all(split.map((parte, i) =>
      criarPreferenciaSimples({
        titulo:  `${cfg.nome} — Parte ${i + 1}/${split.length}`,
        valor:   parte.valor,
        email, nome, cpf, userId,
        planoKey,
        splitIndex: i + 1,
        splitTotal: split.length,
        splitMetodo: parte.metodo,
        parcelas,
      })
    ));
    return { split: true, partes: prefs };
  }

  return criarPreferenciaSimples({ titulo: cfg.nome, valor: cfg.valor, email, nome, cpf, userId, planoKey, parcelas });
}

// PAGADOR COMPLETO NO CHECKOUT PRO (24/09) — mesma régua do pagamento direto (mp-checkout.js):
// a "Qualidade da integração" do MP estava em 47/100 (mínimo 73) e o link de pagamento mandava só
// nome/e-mail/CPF. O MP pede nome E sobrenome, telefone e endereço do comprador. Vem do PERFIL do
// dono da cobrança; leitura falhou ou perfil incompleto → segue com o que tinha (nunca trava).
async function payerDaPreferencia({ nome, email, cpf, userId }) {
  const base = { name: nome, email, identification: cpf ? { type: 'CPF', number: cpf.replace(/\D/g, '') } : undefined };
  if (!userId || !SB_URL || !SB_KEY) return base;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/perfis?id=eq.${encodeURIComponent(userId)}&select=nome,telefone,endereco_cep,endereco_logradouro,endereco_numero`, {
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) { console.error('[mp] perfil do pagador devolveu', r.status, '— preferência segue sem enriquecer'); return base; }
    const [pf] = await r.json().catch(() => []);
    if (!pf) return base;
    const partes = String(pf.nome || nome || '').trim().split(/\s+/).filter(Boolean);
    const tel = String(pf.telefone || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
    const numero = Number(String(pf.endereco_numero || '').replace(/\D/g, '')) || undefined;
    return {
      ...base,
      ...(partes.length ? { name: partes[0], surname: partes.slice(1).join(' ') || partes[0] } : {}),
      ...(tel.length >= 10 ? { phone: { area_code: tel.slice(0, 2), number: tel.slice(2) } } : {}),
      ...(pf.endereco_cep ? { address: { zip_code: String(pf.endereco_cep).replace(/\D/g, ''), street_name: pf.endereco_logradouro || undefined, street_number: numero } } : {}),
    };
  } catch (e) { console.error('[mp] enriquecer pagador da preferência falhou (segue sem):', e?.message || e); return base; }
}

async function criarPreferenciaSimples({ titulo, valor, email, nome, cpf, userId, planoKey, splitIndex, splitTotal, splitMetodo, parcelas }) {
  const excludedMethods = [];
  if (splitMetodo === 'pix')     excludedMethods.push('credit_card', 'debit_card', 'ticket');
  if (splitMetodo === 'cartao')  excludedMethods.push('bank_transfer', 'ticket');
  if (splitMetodo === 'debito')  excludedMethods.push('credit_card', 'bank_transfer', 'ticket');

  const installments = parcelas ? Number(parcelas) : 12;

  const body = {
    items: [{
      id:           planoKey,
      title:        titulo,
      description:  titulo,          // qualidade da integração MP: descrição + categoria do item
      category_id:  'services',
      quantity:     1,
      currency_id:  'BRL',
      unit_price:   Number(valor),
    }],
    payer: await payerDaPreferencia({ nome, email, cpf, userId }),
    back_urls: {
      success: `${BASE_URL}/#/checkout?plano=${planoKey}&status=approved`,
      failure: `${BASE_URL}/#/checkout?plano=${planoKey}&status=rejected`,
      pending: `${BASE_URL}/#/checkout?plano=${planoKey}&status=pending`,
    },
    auto_return:        'approved',
    notification_url:   WEBHOOK,
    statement_descriptor: 'BIDPRO BRASIL',
    external_reference: `${userId}|${planoKey}${splitIndex ? `|split${splitIndex}of${splitTotal}` : ''}`,
    expires:            false,
    payment_methods: {
      excluded_payment_methods: excludedMethods.map(id => ({ id })),
      excluded_payment_types:   [],
      installments:             installments,
    },
    metadata: { userId, planoKey, splitIndex, splitTotal },
  };

  const pref = await mpPost('/checkout/preferences', body, `tsn-pref-${body.external_reference}`.slice(0, 64));
  return {
    preferenceId: pref.id,
    initPoint:    pref.init_point,        // produção
    sandboxPoint: pref.sandbox_init_point, // sandbox
    valor,
  };
}

/**
 * Compra AVULSA de produto (ebook/curso) via Checkout Pro (redirect hospedado).
 * Inicia a compra (RPC), marca a preferência com external_reference = compra_id
 * (uuid) → o webhook casa como PRODUTO e ativa + credita a comissão do parceiro.
 * Preço SEMPRE do servidor (RPC lê o cadastro), nunca do cliente.
 */
// O extrato do cartão precisa bater com o que a pessoa aceitou: cobrar por dois cursos e
// descrever um só gera contestação com razão.
function tituloComExtras(ini) {
  const base = String(ini?.titulo || 'Produto BidPro');
  const n = Array.isArray(ini?.extras) ? ini.extras.length : 0;
  return (n > 0 ? `${base} + ${n} item${n > 1 ? 'ns' : ''}` : base).slice(0, 250);
}

async function criarPreferenciaProduto({ produto_tipo, produto_id, ref, email, nome, cpf, userId, extras, atrib, _req, _emailConta }) {
  if (!['ebook', 'curso'].includes(produto_tipo) || !produto_id) throw new Error('Produto inválido');
  const iniRes = await fetch(`${SB_URL}/rest/v1/rpc/comprar_produto_iniciar`, {
    method: 'POST',
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
    // `extras` diz QUAIS itens o cliente aceitou no order bump. O preço deles NÃO vem daqui:
    // a RPC confere cada um contra o cadastro e recalcula. O total cobrado é sempre ini.valor.
    body: JSON.stringify({ p_user_id: userId, p_produto_tipo: produto_tipo, p_produto_id: produto_id, p_ref: ref || null, p_extras: Array.isArray(extras) ? extras : [] }),
  });
  const ini = iniRes.ok ? await iniRes.json() : null;
  if (!ini?.ok) throw new Error(ini?.erro || 'nao_iniciado');
  if (ini.ja_tem) return { ja_tem: true };
  // Origem desta compra + InitiateCheckout ao conjunto de dados da campanha do produto (13/12). Nunca lança.
  await iniciarCheckoutMeta({ req: _req, atrib, compraId: ini.compra_id, userId, email: _emailConta || email, produtoTipo: produto_tipo, produtoId: produto_id, valor: ini.valor });

  const back = `${BASE_URL}/#/p/${produto_tipo}/${produto_id}`;
  const pref = await mpPost('/checkout/preferences', {
    items: [{ id: String(produto_id), title: tituloComExtras(ini), description: tituloComExtras(ini), category_id: 'services', quantity: 1, currency_id: 'BRL', unit_price: Number(ini.valor) }],
    payer: await payerDaPreferencia({ nome, email, cpf, userId }),
    back_urls: { success: `${back}?pago=1`, pending: `${back}?pago=pending`, failure: `${back}?pago=fail` },
    auto_return: 'approved',
    notification_url: WEBHOOK,
    statement_descriptor: 'BIDPRO BRASIL',
    external_reference: ini.compra_id,               // uuid → webhook trata como PRODUTO
    expires: false,
    metadata: { tipo: 'produto', compra_id: ini.compra_id, user_id: userId },
  }, `tsn-prod-${ini.compra_id}`);
  return { preferenceId: pref.id, initPoint: pref.init_point, sandboxPoint: pref.sandbox_init_point, compra_id: ini.compra_id, valor: ini.valor };
}

// PREÇO PROMOCIONAL DE PLANO (22/10, dono). O link de plano (`/promo/<código>` → checkout?promo=) só MOSTRAVA o
// desconto: o preapproval saía com o preço de planos_config. Agora o servidor confere o código (RPC
// promo_plano_preco: link ativo, do MESMO plano, no prazo, reservado a este usuário, só explorador, e benefício
// não perdido por assinatura promocional cancelada/pausada) e cobra o valor do link. Código inválido NÃO cai no
// preço cheio calado — erra com o motivo: a pessoa clicou numa oferta e tem de saber que ela não vale.
const MOTIVO_PROMO = {
  link_inativo: 'Este link promocional não está mais ativo.',
  link_nao_e_deste_plano: 'Este link promocional não vale para este plano.',
  link_vencido: 'Este link promocional venceu.',
  link_ja_usado: 'Este link promocional já foi usado por outra pessoa.',
  so_para_explorador: 'Este link promocional é só para quem ainda não tem plano pago.',
  lote_esgotado: 'As vagas deste lote da promoção acabaram. Você pode assinar pelo valor normal na página de Planos.',
  lote_em_andamento: 'As últimas vagas deste lote estão em pagamento agora. Tente de novo em 30 minutos.',
  ja_assinou: 'Esta oferta é só para a primeira assinatura. Você pode assinar pelo valor normal na página de Planos.',
  cpf_ja_usou: 'Este CPF já usou esta oferta ou já tem assinatura.',
  falta_cpf: 'Complete o seu CPF no cadastro para usar esta oferta.',
  beneficio_perdido: 'O preço promocional foi perdido porque a assinatura anterior com ele foi interrompida. A nova contratação é pelo preço normal.',
};
async function precoPromocional(promo, userId, planoKey) {
  if (!promo) return null;
  const r = await fetch(`${SB_URL}/rest/v1/rpc/promo_plano_preco`, {
    method: 'POST',
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_codigo: String(promo), p_user_id: userId, p_plano: planoKey }),
  });
  if (!r.ok) throw new Error(`Não foi possível conferir o link promocional (HTTP ${r.status}). Tente de novo em instantes.`);
  const j = await r.json();
  if (!j?.ok) throw new Error(MOTIVO_PROMO[j?.motivo] || 'Este link promocional não vale para a sua conta.');
  return { preco: Number(j.preco), codigo: j.codigo };
}

/**
 * Cria assinatura recorrente (Preapproval) para planos mensais.
 * MP cobra automaticamente todo mês no cartão salvo.
 */
async function criarAssinatura({ plano: planoKey, email, nome, cpf, userId, promo }) {
  const cfg = (await carregarPrecos())[planoKey];
  if (!cfg || !cfg.recorrente) throw new Error(`Plano ${planoKey} não é recorrente`);
  recusarForaDeVenda(cfg);
  const pr = await precoPromocional(promo, userId, planoKey);

  const body = {
    reason:            pr ? `${cfg.nome} — condição promocional` : cfg.nome,
    auto_recurring: {
      frequency:       cfg.frequency ?? 1,
      frequency_type:  cfg.frequency_type ?? 'months',
      transaction_amount: pr ? pr.preco : cfg.valor,
      currency_id:     'BRL',
    },
    payer_email:       email,
    back_url:          `${BASE_URL}/#/checkout?plano=${planoKey}&status=assinatura`,
    notification_url:  WEBHOOK,
    external_reference: `${userId}|${planoKey}`,
    status:            'pending',
    metadata:          { userId, planoKey, cpf, ...(pr ? { promo: pr.codigo } : {}) },
    // Assinaturas: somente cartão de crédito
    payment_methods_allowed: [
      { payment_type: 'credit_card' },
    ],
  };

  const sub = await mpPost('/preapproval', body, `tsn-assinatura-${userId}-${planoKey}${pr ? `-${pr.codigo}` : ''}`);
  return {
    assinaturaId: sub.id,
    initPoint:    sub.init_point,
    status:       sub.status,
  };
}

/**
 * Cria assinatura recorrente TRANSPARENTE (sem redirect): recebe o card_token_id
 * tokenizado no browser (SDK do MP) e cria o preapproval já autorizado. O cliente
 * nunca sai do BidPro. Preço SEMPRE do servidor (PLANOS_CONFIG), nunca do cliente.
 */
async function criarAssinaturaTransparente({ plano: planoKey, email, cardTokenId, userId, deviceId, promo }) {
  const cfg = (await carregarPrecos())[planoKey];
  if (!cfg || !cfg.recorrente) throw new Error(`Plano ${planoKey} não é recorrente`);
  recusarForaDeVenda(cfg);
  const pr = await precoPromocional(promo, userId, planoKey);
  if (!cardTokenId) throw new Error('Token do cartão ausente');
  if (!email) throw new Error('E-mail do pagador ausente');

  const body = {
    reason:             pr ? `${cfg.nome} — condição promocional` : cfg.nome,
    external_reference: `${userId}|${planoKey}`,
    payer_email:        email,
    card_token_id:      cardTokenId,
    // 'authorized' + card_token_id = MANDATO aceito pelo cartão tokenizado (fluxo
    // transparente, sem init_point/redirect). NÃO quer dizer que a cobrança saiu —
    // ver o bloco de ativação abaixo.
    status:             'authorized',
    back_url:           `${BASE_URL}/#/checkout?plano=${planoKey}&status=assinatura`,
    notification_url:   WEBHOOK,
    auto_recurring: {
      frequency:          cfg.frequency ?? 1,
      frequency_type:     cfg.frequency_type ?? 'months',
      transaction_amount: pr ? pr.preco : Number(cfg.valor), // servidor manda no preço (o promocional também vem do banco)
      currency_id:        'BRL',
    },
  };

  // O MP pode recusar a criação do mandato de forma SÍNCRONA (token de cartão já usado,
  // cartão inválido, recusa de antifraude na validação inicial) — `mpPost` lança com a
  // mensagem CRUA da API (inglês/espanhol, às vezes um JSON de `cause`). Isso chegava ao
  // cliente como está: um Investidor Pro real bateu nisso (2ª tentativa, `cc_rejected_high_risk`
  // na cobrança) e viu a mensagem interna em vez de "cartão recusado, tente outro" — a 3ª
  // tentativa (outro token, mesmo cartão) foi aprovada. O motivo técnico segue no log do
  // servidor; o cliente recebe uma frase que diz o que fazer.
  let sub;
  try {
    // cardTokenId é de uso único (SDK do MP) — incluí-lo na chave garante que um retry com
    // o MESMO token reaproveita o preapproval já criado, sem colidir com uma tentativa
    // seguinte (novo token) do mesmo usuário/plano.
    sub = await mpPost('/preapproval', body, `tsn-assinatura-tr-${userId}-${planoKey}-${String(cardTokenId).slice(0, 24)}`, deviceId);
  } catch (e) {
    console.error('[mp] preapproval recusado:', e.message);
    await auditLogAte({ acao: 'cartao_recusado', user_id: userId, detalhes: { ref: `${userId}|${planoKey}`, gateway: 'mercadopago', motivo: String(e.message || '').slice(0, 160) }, sucesso: false });
    throw new Error('Não foi possível autorizar o cartão. Verifique os dados ou tente outro cartão.', { cause: e });
  }

  // ATIVAÇÃO SÓ COM DINHEIRO NA CONTA (decisão do dono, 16/08).
  //
  // Este bloco ativava o plano quando `sub.status === 'authorized'`, com o comentário
  // "MP autorizou/cobrou já" — e essas são DUAS COISAS, não uma. `authorized` é o
  // mandato: o MP validou o cartão (transação de R$ 0,00, `card_validation`) e ganhou
  // permissão de cobrar. A primeira cobrança é assíncrona. No 1º assinante Pro ela veio
  // 22 minutos depois e foi RECUSADA por antifraude (`cc_rejected_high_risk`), zero real
  // recebido — mas o mandato estava `authorized` desde o primeiro segundo.
  //
  // Ativar aqui dava acesso pago a quem podia nunca pagar (e, com o e-mail de
  // boas-vindas que saía junto no fluxo do visitante, ainda avisava que estava tudo
  // certo). Quem ativa agora é `ativarPlanoDireto` no webhook, e só quando a ativação
  // carrega cobrança RECEBIDA (`gatewayPaymentId` + valor > 0). A recuperação por
  // reconciliação continua valendo — ela também exige cobrança real.
  //
  // `ativado: false` é o retorno honesto: o mandato existe, o acesso ainda não.
  return { assinaturaId: sub.id, status: sub.status, ativado: false, acesso: 'aguardando_pagamento' };
}

async function verificar({ paymentId, assinaturaId, userId }) {
  // SEGURANÇA: só o DONO consulta, e devolvemos SÓ o status — nunca o objeto MP cru.
  // Antes, qualquer logado passava um paymentId (numérico/enumerável) e recebia o
  // pagamento MP completo de OUTRO cliente (e-mail, CPF, dígitos do cartão) — IDOR/PII.
  // Amarra pelo external_reference (`userId|plano`) ou metadata.user_id.
  if (assinaturaId) {
    const s = await mpGet(`/preapproval/${assinaturaId}`);
    const dono = String(s?.external_reference || '').split('|')[0];
    if (!dono || dono !== String(userId)) return { tipo: 'assinatura', status: 'nao_autorizado' };
    return { tipo: 'assinatura', status: s.status };
  }
  const p = await mpGet(`/v1/payments/${paymentId}`);
  const dono = String(p?.external_reference || '').split('|')[0]
    || String(p?.metadata?.user_id ?? p?.metadata?.userId ?? '');
  if (!dono || dono !== String(userId)) return { tipo: 'pagamento', status: 'nao_autorizado' };
  return { tipo: 'pagamento', status: p.status, statusDetalhe: p.status_detail };
}

async function cancelarAssinatura({ assinaturaId, email, userId, trilha = 'principal' }) {
  trilha = trilha === 'veiculos' ? 'veiculos' : 'principal';
  // Cancela a renovação automática. Se não vier o id da assinatura, busca os
  // preapprovals ativos do pagador por e-mail — mas SEMPRE filtrando pelo
  // external_reference `${userId}|plano` do usuário AUTENTICADO. Sem esse filtro,
  // o `email` (vindo do body) permitiria cancelar a assinatura de um terceiro (IDOR).
  let ids = [];
  if (assinaturaId) {
    // Id vindo do corpo (20/10): confere o DONO antes de cancelar — sem isto qualquer usuário logado
    // cancelava o mandato de outro sabendo o id (o filtro anti-IDOR só valia na busca por e-mail).
    const pre = await mpGet(`/preapproval/${encodeURIComponent(String(assinaturaId))}`).catch(() => null);
    if (!pre || String(pre.external_reference || '').split('|')[0] !== String(userId)) {
      return { ok: false, cancelados: 0, erro: 'assinatura_de_outra_conta_ou_inexistente' };
    }
    ids = [assinaturaId];
  } else if (email && userId) {
    try {
      const r = await mpGet(`/preapproval/search?payer_email=${encodeURIComponent(email)}&status=authorized`);
      // DUAS TRILHAS (20/10): `trilha` = 'veiculos' cancela só a assinatura de Veículos; o padrão
      // ('principal') cancela Pro/Combo/Clube e deixa a de Veículos em paz.
      ids = (r?.results || [])
        .filter(x => String(x.external_reference || '').split('|')[0] === userId)
        .filter(x => (/^veiculos/.test(String(x.external_reference || '').split('|')[1] || '') ? 'veiculos' : 'principal') === trilha)
        .map(x => x.id).filter(Boolean);
    } catch (_) { ids = []; }
  }
  if (!ids.length) return { ok: true, cancelados: 0, nenhuma: true };
  let cancelados = 0;
  for (const id of ids) {
    try { await mpPut(`/preapproval/${id}`, { status: 'cancelled' }); cancelados++; } catch (_) {}
  }
  if (cancelados > 0 && userId) await logAtividade(userId, 'assinatura_cancelada', `${cancelados} assinatura(s) MP`, { gateway: 'mercadopago', assinaturaId: assinaturaId || null, cancelados });
  return { ok: true, cancelados };
}

// ─── Main handler ─────────────────────────────────────────────────────────────

// Formato Node (req, res) desde 24/09 — mesmas respostas do formato Web anterior.
export default async function handler(req, res) {
  if (await pedidoRepetido(req, 'mp')) { res.status(409).json(CORPO_REPETIDO); return; } // comando repetido pela rede/navegador (30/10)
  if (req.method === 'OPTIONS') return res.status(200).send('ok');
  if (req.method !== 'POST') return res.status(405).send('method not allowed');

  if (!TOKEN) return res.status(500).json({ error: 'MP_ACCESS_TOKEN não configurado' });

  let user;
  try { user = await getUser(req); } catch { /* getUser retorna null em falha */ }
  if (!user) return res.status(401).json({ error: 'Não autenticado' });

  let body;
  try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { body = null; }
  if (!body || typeof body !== 'object') return res.status(400).json({ error: 'Body inválido' });

  const { action, ...params } = body;
  // SPLIT FECHADO (05/10, pendência 106): criarPreferencia aceitava `split` do body com
  // `valor` livre por parte — o cliente escolhia quanto pagar. Nenhuma tela usa; recusa
  // explícita em vez de ignorar calado, para quem chamar saber que não existe.
  if (Object.prototype.hasOwnProperty.call(params, 'split')) {
    return res.status(400).json({ error: 'split_nao_suportado', motivo: 'Pagamento dividido não é aceito por esta rota.' });
  }
  // Segurança: o usuário do checkout é SEMPRE o autenticado (evita IDOR)
  params.userId = user.id;
  // CPF + role SEMPRE do perfil autenticado (decifra o cpf_enc; não confia no body).
  let roleAtual = null;
  try {
    const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const KEY = process.env.SUPABASE_SERVICE_KEY;
    const r = await fetch(`${SB}/rest/v1/perfis?id=eq.${user.id}&select=role,cpf,cpf_enc`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` } });
    if (r.ok) { const [row] = await r.json(); roleAtual = row?.role || null; const dec = await cpfDoRegistro(row); if (dec) params.cpf = dec; }
  } catch { /* mantém params.cpf do body como fallback */ }

  // GATE "1 assessoria por vez" no SERVIDOR (a regra não pode viver só na tela): bloqueia
  // criar uma 2ª cobrança de assessoria enquanto a atual não teve arremate sinalizado.
  if (/^assessorado/.test(String(params.plano || '')) && ['criar_preferencia', 'criar_assinatura', 'criar_assinatura_transparente'].includes(action)) {
    const gate = await podeContratarAssessoria({ userId: user.id, email: user.email, role: roleAtual });
    if (!gate.podeContratar) return res.status(409).json({ error: 'assessoria_bloqueada', motivo: gate.motivo });
  }

  try {
    let result;
    switch (action) {
      case 'criar_preferencia':  result = await criarPreferencia(params);   break;
      case 'criar_preferencia_produto': result = await criarPreferenciaProduto({ ...params, _req: req, _emailConta: user.email }); break;
      case 'criar_assinatura':   result = await criarAssinatura(params);    break;
      case 'criar_assinatura_transparente': result = await criarAssinaturaTransparente(params); break;
      case 'verificar':          result = await verificar(params);           break;
      case 'cancelar_assinatura': result = await cancelarAssinatura(params); break;
      default:
        return res.status(400).json({ error: `Action desconhecida: ${action}` });
    }
    return res.status(200).json(result);
  } catch (err) {
    console.error(`[mp] action=${action}`, err.message);
    return res.status(500).json({ error: err.message });
  }
}
