/**
 * Webhook Asaas → normaliza eventos e delega ao _webhook-core.js
 * Documentação Asaas: https://docs.asaas.com/reference/webhooks
 */
import { registrarVendaAsaas, registrarDevolucaoAsaas } from './_notas-fiscais.js';
import crypto from 'crypto';
import {
  processarConfirmado,
  processarVencido,
  processarRecusado,
  processarChargeback,
  processarChargebackRevertido,
  processarReembolso,
  eventoJaProcessado,
  removerEventoProcessado,
  registrarPagamentoParaConferir,
  registrarConversaoAnuncio,
  registrarLiberacaoPagamento,
  buscarCliente,
  planoDaReferencia,
} from './_webhook-core.js';
import { cancelarOutrasRecorrencias, assinaturaAsaasNuncaPaga, apagarAssinaturaAsaas, temOutraRecorrenciaAtiva } from './_recorrencia-unica.js';
import { reverterHonorarioEstornado, reverterCobrancaAvulsaEstornada } from './_honorario-estorno.js';
import { registrarTaxaObservada } from './_gateway-taxas.js';
import { compraMeta } from './_meta-produto.js';
import { enviarAcessoProduto } from './_acesso-produto.js';
import { splitsQueNaoSaem } from './_split-conferir.js';
import { pedidoDoQr, anotar } from './_pix-asaas.js';

const EVENTOS_CHARGEBACK = [
  'PAYMENT_CHARGEBACK_REQUESTED',
  'PAYMENT_CHARGEBACK_DISPUTE',
  // PAYMENT_AWAITING_CHARGEBACK_REVERSAL saiu (11/12): é a disputa GANHA pela loja — o dinheiro volta. Tratá-lo como
  // chargeback reabria o honorário/cobrança já paga, e nada o fechava de novo.
  'PAYMENT_DISPUTE',
  'CHARGEBACK',
];

// Reembolso (refund) — antes caíam em "ignorados": a comissão de rede NÃO era estornada e
// o plano NÃO era suspenso (refund + comissão paga = perda dupla / fraude). Total suspende;
// parcial só estorna a comissão (cliente pagou a maior parte).
const EVENTOS_REEMBOLSO_TOTAL = ['PAYMENT_REFUNDED'];
const EVENTOS_REEMBOLSO_PARCIAL = ['PAYMENT_PARTIALLY_REFUNDED'];

// Compra AVULSA de produto: o pagamento carrega externalReference = compras_produtos.id
// (uuid). Esse caminho é 100% separado do de PLANO (nunca eleva role): ativa a compra e
// credita a comissão do parceiro via RPC service-role.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_SVC = process.env.SUPABASE_SERVICE_KEY;
async function rpcProduto(fn, payload) {
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: AbortSignal.timeout(10000),
    });
    return r.ok ? await r.json() : { ok: false, http: r.status };
  } catch (e) { return { ok: false, erro: String(e?.message || e) }; }
}

// Comissão de produto sobre o LÍQUIDO (05/12, dono): antes de confirmar, grava na compra o bruto
// menos a tarifa PADRÃO do Asaas. Parcelado: total lido do parcelamento (a parcela não traz o total). O banco usa min(líquido, preço) como base, então o
// juro repassado no cartão não comissiona. Falha aqui NÃO trava a liberação: sem líquido gravado,
// confirmar_compra_produto desconta a tarifa do gateway (15/12; antes caía no bruto) — e o motivo fica no log.
async function gravarLiquidoProduto(compraId, pagReal, asaasUrl, apiKey) {
  try {
    // Base = BRUTO menos a tarifa PADRÃO do Asaas (regra comissao.liquido_tarifa_padrao), não o
    // netValue: o bônus de afiliado reduz a tarifa da EMPRESA e esse ganho não vai para o parceiro.
    let bruto = Number(pagReal.value) || 0, n = 1;
    // 17/12: só a 1ª parcela grava. As demais chegam com a compra já ativa e o update não acha linha `pendente` —
    // davam 11 "erros" por venda em 12x (falso alarme no monitor de runtime), sem nada a gravar.
    if (pagReal.installment && Number(pagReal.installmentNumber) > 1) return;
    if (pagReal.installment) {
      const r = await fetch(`${asaasUrl}/installments/${encodeURIComponent(pagReal.installment)}`, {
        headers: { access_token: apiKey }, signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) { console.error('[asaas-webhook] líquido: parcelamento HTTP', r.status); return; }
      const inst = await r.json();
      n = Number(inst?.installmentCount) || 0;
      if (!n) { console.error('[asaas-webhook] líquido: parcelamento sem installmentCount'); return; }
      bruto = Number(inst?.value) || Math.round(bruto * n * 100) / 100;
    }
    if (!(bruto > 0)) return;
    const meio = pagReal.billingType === 'CREDIT_CARD' ? 'cartao' : 'boleto';
    const res = await rpcProduto('compra_registrar_liquido', { p_compra_id: compraId, p_bruto: bruto, p_meio: meio, p_parcelas: n });
    if (!res?.ok) console.error('[asaas-webhook] líquido: compra_registrar_liquido', JSON.stringify(res).slice(0, 200));
  } catch (e) { console.error('[asaas-webhook] líquido:', e?.message || e); }
}

// SPLIT CONFERIDO (14/12, #668): antes de confirmar, o que o Asaas diz que não vai sair (cancelado, recusado, carteira
// fora do split) sai da compra — a comissão cai no saldo do parceiro em vez de ser lançada como "repassada". Não ler
// o split não muda nada (ver _split-conferir.js); erro de gravação LANÇA (5xx, o Asaas reenvia), nunca confirma errado.
async function conferirSplitProduto(compraId, pagReal, asaasUrl, apiKey) {
  const r = await fetch(`${SB_URL}/rest/v1/compras_produtos?id=eq.${encodeURIComponent(compraId)}&status=eq.pendente&select=split_wallet_id,split_coprod_valor,split_rede`, {
    headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` }, signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`split: compra ilegível HTTP ${r.status}`);
  const [compra] = await r.json();
  if (!compra || !(compra.split_wallet_id || Number(compra.split_coprod_valor) > 0 || (compra.split_rede || []).length)) return null;
  let splits = Array.isArray(pagReal.split) ? pagReal.split : null;
  if (!splits) {
    const p = await fetch(`${asaasUrl}/payments/${encodeURIComponent(pagReal.id)}`, { headers: { access_token: apiKey }, signal: AbortSignal.timeout(10000) })
      .catch((e) => { console.error('[asaas-webhook] split: pagamento ilegível:', e?.message || e); return null; });
    const pj = p?.ok ? await p.json().catch(() => null) : null;
    splits = Array.isArray(pj?.split) ? pj.split : null;
  }
  if (!splits) {
    console.error('[asaas-webhook] split NÃO conferido (Asaas não devolveu a lista) — compra', compraId, 'segue como repassada; conferir no painel');
    return { conferido: false };
  }
  const { patch, motivos } = splitsQueNaoSaem(compra, splits);
  if (!patch) return { conferido: true };
  const u = await fetch(`${SB_URL}/rest/v1/compras_produtos?id=eq.${encodeURIComponent(compraId)}&status=eq.pendente`, {
    method: 'PATCH', headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify(patch), signal: AbortSignal.timeout(10000),
  });
  const linhas = u.ok ? await u.json().catch(() => []) : [];
  if (!u.ok || !linhas.length) throw new Error(`split: correção não gravou HTTP ${u.status}`);
  console.warn('[asaas-webhook] split que não sai vai para o saldo:', compraId, motivos.join(' | '));
  return { conferido: true, corrigido: motivos };
}

// Estorno de compra PARCELADA no cartão (05/12, PPA7D): cada parcela é um pagamento próprio no
// Asaas, todas com a mesma externalReference (= compras_produtos.id). A compra guarda o id da
// parcela que a CONFIRMOU; reembolso/chargeback chegam com o id de QUALQUER parcela, e casar por
// ele não acharia nada — a compra seguiria ativa com o dinheiro devolvido. Para parcela, o id
// usado no estorno é o que a compra guardou. Não conseguir ler → { erro } (o chamador devolve 5xx
// e o Asaas reenvia), nunca "estorno de nada".
async function idEstornoProduto(compraId, pagReal) {
  if (!pagReal.installment) return { id: pagReal.id };
  try {
    const r = await fetch(`${SB_URL}/rest/v1/compras_produtos?id=eq.${encodeURIComponent(compraId)}&select=gateway_payment_id`, {
      headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` }, signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) return { erro: `compras_produtos_${r.status}` };
    const [c] = await r.json();
    return { id: c?.gateway_payment_id || pagReal.id };
  } catch (e) { return { erro: String(e?.message || e) }; }
}

// A compra já estava ativa por OUTRO pagamento? (13/12) `result` é o retorno de confirmar_compra_produto, que no
// ja_ativo devolve o gateway_payment_id gravado. Sem id gravado (compra antiga/manual) não há como comparar: false.
// Parcela do mesmo parcelamento que a gravada é legítima; ler a gravada falhou → lança (o chamador devolve 5xx).
async function produtoPagoEmDobro(result, pagReal, asaasUrl, apiKey) {
  if (!result?.ok || !result.ja_ativo) return false;
  const gravado = String(result.gateway_payment_id || '');
  if (!gravado || gravado === String(pagReal.id)) return false;
  if (pagReal.installment) {
    const r = await fetch(`${asaasUrl}/payments/${encodeURIComponent(gravado)}`, {
      headers: { access_token: apiKey }, signal: AbortSignal.timeout(10000),
    });
    // 404 = o gravado não é do Asaas (ex.: id do Mercado Pago): é outro pagamento, então segue para a conferência.
    if (!r.ok && r.status !== 404) throw new Error(`conferir parcela ${gravado}: HTTP ${r.status}`);
    const g = r.ok ? await r.json() : null;
    if (g?.installment && g.installment === pagReal.installment) return false;
  }
  return true;
}

// Título do produto (para o `content_name` da conversão) — best-effort: sem título a
// conversão ainda sai, só sem o rótulo legível no Meta (nunca vale bloquear a venda por isso).
async function tituloDoProduto(tipo, id) {
  try {
    const tabela = tipo === 'curso' ? 'cursos_admin' : tipo === 'ebook' ? 'ebooks_admin' : null;
    if (!tabela) return null;
    const r = await fetch(`${SB_URL}/rest/v1/${tabela}?id=eq.${encodeURIComponent(id)}&select=titulo`, {
      headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` }, signal: AbortSignal.timeout(5000),
    });
    const [row] = r.ok ? await r.json() : [];
    return row?.titulo || null;
  } catch { return null; } // padrao-ok: título é só o rótulo legível da conversão (content_name); sem ele o Purchase ainda sai, com o fallback `${tipo} ${id}` — nunca vale bloquear a venda por uma falha de leitura de nome
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();

  // Verifica token secreto — rejeita sempre se não configurado ou inválido
  const webhookToken = process.env.ASAAS_WEBHOOK_TOKEN;
  if (!webhookToken) {
    console.error('[asaas] ASAAS_WEBHOOK_TOKEN não configurado — rejeitando webhook');
    return res.status(500).json({ error: 'Webhook não configurado' });
  }
  const received = req.headers['asaas-access-token']
    || req.headers['authorization']?.replace('Bearer ', '');
  // 19/08: length em caracteres × timingSafeEqual em bytes — multibyte dava RangeError/500.
  const bufReceived = Buffer.from(String(received || ''));
  const bufToken = Buffer.from(webhookToken);
  const tokOk = !!received && bufReceived.length === bufToken.length &&
    crypto.timingSafeEqual(bufReceived, bufToken);
  if (!tokOk) {
    console.warn('[asaas] token inválido ou ausente');
    return res.status(401).json({ error: 'Não autorizado' });
  }

  const event = req.body;
  if (!event?.event || !event?.payment) {
    return res.status(400).json({ error: 'Payload inválido' });
  }

  const tipo      = event.event;
  const pag       = event.payment;
  if (!pag?.id) return res.status(400).json({ error: 'Pagamento sem id' });

  // SEGURANÇA: NÃO confiar nos valores do corpo (valor/customer/status poderiam ser
  // forjados por quem obtivesse o token). Re-busca o pagamento na API do Asaas por id
  // e usa os valores AUTORITATIVOS — mesmo modelo do webhook do Mercado Pago, que
  // refaz o fetch. Sem isso, o token era o único fator e um POST forjado elevava plano.
  const ASAAS_URL = process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';
  const ASAAS_API_KEY = (process.env.ASAAS_API_KEY || '').trim();
  if (!ASAAS_API_KEY) return res.status(500).json({ error: 'ASAAS_API_KEY não configurado' });
  let pagReal = null;
  try {
    const rr = await fetch(`${ASAAS_URL}/payments/${encodeURIComponent(pag.id)}`, {
      headers: { access_token: ASAAS_API_KEY }, signal: AbortSignal.timeout(10000),
    });
    if (rr.ok) pagReal = await rr.json();
  } catch { /* rede/timeout → cai no 502 abaixo (Asaas reenvia depois) */ }
  if (!pagReal?.id) return res.status(502).json({ error: 'Falha ao verificar pagamento no Asaas' });

  const valor = Number(pagReal.value);
  if (!valor || valor <= 0) return res.status(400).json({ error: 'Valor de pagamento inválido' });

  // Confirmação só eleva se a API confirma status pago DE FATO (defende contra um
  // evento "confirmado" forjado sobre um pagamento que não foi pago).
  const STATUS_PAGO = new Set(['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH']);
  if ((tipo === 'PAYMENT_CONFIRMED' || tipo === 'PAYMENT_RECEIVED') && !STATUS_PAGO.has(pagReal.status)) {
    return res.status(200).json({ ok: true, ignorado: 'status_nao_pago', status: pagReal.status });
  }

  // Rebaixamento só com o status REAL (pentest 19/12, #738 d): estorno, chargeback e atraso confiavam no
  // tipo do evento. Quem tivesse o token do webhook rebaixava cliente e estornava comissão com um POST
  // forjado. Agora o status da API tem que bater; senão ignora e deixa rastro no log (o 2º fator).
  // Reembolso PARCIAL fica de fora: o status do pagamento continua "recebido" nesse caso.
  const STATUS_ESPERADO = [
    [EVENTOS_REEMBOLSO_TOTAL, ['REFUNDED', 'REFUND_REQUESTED', 'REFUND_IN_PROGRESS']],
    [EVENTOS_CHARGEBACK, ['CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE', 'AWAITING_CHARGEBACK_REVERSAL', 'REFUNDED']],
    [['PAYMENT_OVERDUE'], ['OVERDUE']],
  ];
  for (const [eventos, aceitos] of STATUS_ESPERADO) {
    if (eventos.includes(tipo) && !aceitos.includes(pagReal.status)) {
      console.error('[asaas-webhook] evento sem status correspondente na API — ignorado', { tipo, status: pagReal.status, pagamento: pagReal.id });
      return res.status(200).json({ ok: true, ignorado: 'status_nao_confere', status: pagReal.status });
    }
  }

  // PIX PELA CHAVE FIXA (30/12, dono): o pagamento de um QR estático chega sem externalReference; quem diz de qual
  // cobrança ele é, é o pixQrCodeId. Lido ANTES da marca de idempotência: se o banco falhar, o Asaas reenvia.
  let pedidoPix = null;
  if (pagReal.pixQrCodeId && !pagReal.externalReference) {
    try { pedidoPix = await pedidoDoQr(pagReal.pixQrCodeId); }
    catch (e) {
      console.error('[asaas-webhook] pedido do Pix ilegível:', pagReal.id, e?.message || e);
      return res.status(502).json({ error: 'pix_pedido_ilegivel' });
    }
  }

  // Idempotência: o Asaas reenvia eventos. Se já tratamos este (pagamento, evento),
  // responde OK sem reprocessar.
  if (await eventoJaProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo })) {
    return res.status(200).json({ ok: true, duplicado: true });
  }

  // O Asaas retorna payment.customer como STRING (id do cliente, ex. "cus_000...").
  const cust = pagReal.customer;
  const custId    = typeof cust === 'string' ? cust : (cust?.id || null);
  const custEmail = (cust && typeof cust === 'object') ? (cust.email || null) : null;
  const extRef = pedidoPix ? `cobranca_avulsa|${pedidoPix.cobranca_avulsa_id}` : String(pagReal.externalReference || '').trim();
  // BASE DA COMISSÃO = valor líquido recebido, não o bruto cobrado do cliente (15/09, pedido do
  // dono). `netValue` é o que o Asaas efetivamente repassa após a taxa; ausente, baseComissao desconta a tarifa.
  const valorLiquido = Number(pagReal.netValue) > 0 ? Number(pagReal.netValue) : null;
  // TAXA REAL (07/11, dono): cada cobrança paga ensina a taxa do Asaas para aquele meio/parcela (gateway_taxas).
  // Só com o pagamento confirmado pela API e netValue presente; nunca derruba o webhook (registrarTaxaObservada loga).
  if (STATUS_PAGO.has(pagReal.status) && pagReal.netValue != null) {
    const meioAsaas = { CREDIT_CARD: 'cartao', PIX: 'pix', BOLETO: 'boleto' }[pagReal.billingType];
    if (meioAsaas) await registrarTaxaObservada({ gateway: 'asaas', meio: meioAsaas, parcelas: Number(pagReal.installmentCount) || 1, ref: `asaas:${pagReal.id}`, valor, liquido: Number(pagReal.netValue) });
  }
  // Quando o dinheiro chega (cartão ~D+32; Pix/boleto na hora) — prende a comissão até lá.
  await registrarLiberacaoPagamento({ gatewayPaymentId: pagReal.id, liberarEm: pagReal.creditDate || pagReal.estimatedCreditDate, gateway: 'asaas' });
  const contexto  = {
    gateway:           'asaas',
    valor,
    valorLiquido,
    descricao:         pagReal.description || '',
    email:             custEmail,
    gatewayCustomerId: custId,
    gatewayPaymentId:  pagReal.id,
    // Guard `servico` alinhado ao MP (preventivo — hoje serviço avulso só existe via
    // mp-checkout, com metadata.tipo='servico'). O Asaas não tem metadata; a CONVENÇÃO
    // para uma futura cobrança de serviço por aqui é externalReference 'servico|…' (ou
    // ':') ou description iniciando com '[servico]'. Sem este campo, processarConfirmado
    // mapearia o valor para PLANO (elevação indevida) e processarRecusado suspenderia a
    // assinatura por um serviço recusado — os dois buracos que o MP já fecha.
    servico: /^servico[|:]/i.test(extRef) || /^\[servico\]/i.test(pagReal.description || ''),
    // TRILHA (20/10): Veículos/Combo pela referência `uid|plano` gravada na assinatura; na falta dela,
    // pela descrição que o Asaas copia da assinatura para cada cobrança. Nunca pelo valor (99,90 = Pro legado).
    planoReferencia: (() => {
      const pr = planoDaReferencia(extRef);
      if (/^(veiculos|combo)(_anual)?$/.test(pr || '')) return pr; // anual desde 21/10
      const d = String(pagReal.description || '');
      if (/^Leil[aã]o de Ve[ií]culos/i.test(d)) return /anual/i.test(d) ? 'veiculos_anual' : 'veiculos';
      if (/^Combo Im[oó]veis/i.test(d)) return /anual/i.test(d) ? 'combo_anual' : 'combo';
      return null;
    })(),
  };

  // Produto avulso? externalReference = compras_produtos.id (uuid). Roteia para o
  // fluxo de PRODUTO (nunca para o de plano) — não pode elevar assinatura.
  const ehProduto = UUID_RE.test(extRef);

  // Honorário de êxito / cobrança avulsa pagos via Asaas (18/09, fallback automático do MP
  // recusado — api/asaas.js ação 'criar_cobranca_fallback'). Mesma convenção de
  // externalReference que aquela ação grava; mesma lógica de crédito de
  // api/mp-webhook.js (idempotente por gateway_payment_id, valor não pode passar do saldo,
  // trigger do banco fecha o honorário quando a soma bate).
  // `honorario|<id>` (legado) ou `honorario|<id>|taxa:<valor>` (30/09: taxa do meio repassada ao
  // cliente — a baixa registra só o honorário, líquido da taxa).
  const mHonorario = extRef.match(/^honorario\|([^|]+)(?:\|taxa:(\d+(?:\.\d{1,2})?))?$/);
  const taxaHonorario = mHonorario?.[2] ? Number(mHonorario[2]) : 0;
  // `cobranca_avulsa|<id>` ou, desde 11/12, `cobranca_avulsa|<id>|taxa:<valor>` (cartão parcelado com a taxa
  // do Asaas repassada ao cliente: a baixa registra só o valor da cobrança).
  const mCobrancaAvulsa = extRef.match(/^cobranca_avulsa\|([^|]+)(?:\|taxa:(\d+(?:\.\d{1,2})?))?$/);
  const taxaAvulsa = mCobrancaAvulsa?.[2] ? Number(mCobrancaAvulsa[2]) : 0;
  // CARTÃO PARCELADO (11/12): no Asaas cada parcela é um pagamento próprio, todas com a mesma
  // externalReference, e no cartão as N chegam confirmadas juntas. Honorário e cobrança avulsa tratam o
  // PARCELAMENTO como UM pagamento: id `inst:<installment>` (idempotente pela UNIQUE de
  // gateway_payment_id) e valor = total do parcelamento. A 1ª parcela dá a baixa; as outras são duplicadas.
  // Não conseguir ler o parcelamento LANÇA (o catch devolve 5xx e o Asaas reenvia), nunca baixa parcial.
  const unidadeServico = async () => {
    if (!pagReal.installment) return { id: String(pagReal.id), valor };
    const r = await fetch(`${ASAAS_URL}/installments/${encodeURIComponent(pagReal.installment)}`, {
      headers: { access_token: ASAAS_API_KEY }, signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(`parcelamento ${pagReal.installment}: HTTP ${r.status}`);
    const inst = await r.json();
    const total = Number(inst?.value) || 0;
    if (!(total > 0)) throw new Error(`parcelamento ${pagReal.installment}: sem valor total`);
    return { id: `inst:${pagReal.installment}`, valor: total };
  };
  const idServico = pagReal.installment ? `inst:${pagReal.installment}` : String(pagReal.id);

  try {
    if (tipo === 'PAYMENT_CONFIRMED' || tipo === 'PAYMENT_RECEIVED') {
      if (ehProduto) {
        await gravarLiquidoProduto(extRef, pagReal, ASAAS_URL, ASAAS_API_KEY);
        await conferirSplitProduto(extRef, pagReal, ASAAS_URL, ASAAS_API_KEY);
        const result = await rpcProduto('confirmar_compra_produto', { p_compra_id: extRef, p_gateway: 'asaas', p_gateway_payment_id: pagReal.id });
        if (result && result.ok === false) {
          // Efeito falhou → desmarca a idempotência e devolve 5xx para o Asaas REENVIAR.
          // Sem isso a compra ficaria presa em 'pendente' e a comissão nunca creditaria
          // (não há cron de reconciliação de compras_produtos).
          await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
          return res.status(502).json({ error: 'confirmar_compra_produto_falhou', detalhe: result });
        }
        // PAGAMENTO EM DOBRO (13/12, bug bounty): compra já ativa por OUTRO pagamento (2º clique gerou outra fatura,
        // ou o cliente pagou também pelo Mercado Pago) era aceita em silêncio — cliente cobrado duas vezes e ninguém
        // via. Vai para a conferência, como honorário e cobrança avulsa. Exceção: as outras parcelas do MESMO
        // parcelamento (cada parcela é um pagamento próprio; a compra guarda o id da 1ª) e o mesmo pagamento
        // (CONFIRMED seguido de RECEIVED). Não conseguir conferir a parcela LANÇA: o catch devolve 5xx e o Asaas reenvia.
        if (await produtoPagoEmDobro(result, pagReal, ASAAS_URL, ASAAS_API_KEY)) {
          await registrarPagamentoParaConferir({ gateway: 'asaas', gatewayPaymentId: pagReal.id, referencia: `produto:${extRef}`, valor, esperado: 0, motivo: 'ja_quitado' });
          return res.status(200).json({ ok: true, ignorado: 'produto_ja_pago_por_outro_pagamento', conferencia: true });
        }
        // Conversão de anúncio (Meta CAPI + Google Ads offline) — só na ativação DE VERDADE
        // (nunca em `ja_ativo`, reenvio do Asaas sobre compra já confirmada antes — contar de
        // novo infla o faturamento reportado ao anúncio). Best-effort, nunca bloqueia a resposta.
        if (result?.ok && !result.ja_ativo && result.user_id) {
          try {
            const titulo = await tituloDoProduto(result.produto_tipo, result.produto_id);
            await registrarConversaoAnuncio({
              userId: result.user_id, valor: result.valor, gateway: 'asaas', email: custEmail,
              base: `${result.produto_tipo}_${result.produto_id}`,
              contentName: titulo || `${result.produto_tipo} ${result.produto_id}`,
              contentIds: [result.produto_id], contentType: result.produto_tipo,
            });
          } catch (e) { console.error('[asaas-webhook] conversao produto:', e?.message || e); }
          // Purchase ao conjunto de dados da CAMPANHA do produto (PPA7D → lançamentos), com a origem da compra.
          await compraMeta({ compraId: extRef, email: custEmail, gateway: 'asaas', gatewayPaymentId: pagReal.id });
          // E-mail de acesso (com o botão de criar senha para quem comprou pelo checkout rápido). Nunca lança.
          await enviarAcessoProduto({ compraId: extRef });
        }
        return res.status(200).json({ ok: true, produto: result });
      }
      if (mHonorario) {
        const arrId = mHonorario[1];
        const un = await unidadeServico();
        const arrRes = await fetch(`${SB_URL}/rest/v1/arrematacoes?id=eq.${arrId}&select=id,honorarios_valor,honorarios_status`, {
          headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` },
        });
        // Leitura FALHA não é "não encontrada" (04/10, varredura): o 200 encerrava a reentrega do
        // Asaas e o honorário PAGO sumia. Falhou → desfaz a marca e devolve 5xx para reentregar.
        if (!arrRes.ok) {
          console.error('[asaas-webhook] honorário: leitura da arrematação falhou', arrRes.status, arrId);
          await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
          return res.status(500).json({ error: 'honorario_leitura_falhou' });
        }
        const [arr] = await arrRes.json();
        if (!arr) return res.status(200).json({ ok: true, ignorado: 'honorario_arrematacao_nao_encontrada' });
        if (['pago', 'distribuido'].includes(arr.honorarios_status)) {
          // 19/10: se ESTE pagamento não é uma das partes já gravadas, é dinheiro a mais (2º boleto/link).
          const jaR = await fetch(`${SB_URL}/rest/v1/honorarios_recebimentos?gateway_payment_id=eq.${encodeURIComponent(un.id)}&select=id&limit=1`, { headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` } });
          if (!jaR.ok) throw new Error(`honorário: leitura do recebimento falhou (${jaR.status})`);
          const [jaParte] = await jaR.json();
          if (!jaParte) await registrarPagamentoParaConferir({ gateway: 'asaas', gatewayPaymentId: un.id, referencia: `arrematacao:${arrId}`, valor: un.valor, esperado: 0, motivo: 'ja_quitado' });
          return res.status(200).json({ ok: true, ignorado: 'honorario_ja_pago', conferencia: !jaParte });
        }
        const jaRes = await fetch(`${SB_URL}/rest/v1/honorarios_recebimentos?gateway_payment_id=eq.${encodeURIComponent(un.id)}&select=id&limit=1`, {
          headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` },
        });
        const [ja] = jaRes.ok ? await jaRes.json() : [];
        if (ja) return res.status(200).json({ ok: true, duplicado: 'honorario_recebimento' });

        const recR = await fetch(`${SB_URL}/rest/v1/honorarios_recebimentos?arrematacao_id=eq.${arrId}&status=eq.confirmado&select=valor`, {
          headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` },
        });
        const confirmados = recR.ok ? await recR.json() : [];
        const jaRecebido = confirmados.reduce((s, x) => s + Number(x.valor || 0), 0);
        const total = Number(arr.honorarios_valor) || 0;
        const esperado = Math.max(0, Math.round((total - jaRecebido) * 100) / 100);
        const valorHon = Math.round((un.valor - taxaHonorario) * 100) / 100; // o que é HONORÁRIO (sem a taxa repassada)
        if (esperado <= 0 || valorHon <= 0 || valorHon > esperado + Math.max(1, esperado * 0.01)) {
          console.error('[asaas-webhook] honorario valor incompatível', { arrId, valor: un.valor, taxaHonorario, valorHon, esperado, total, jaRecebido });
          await registrarPagamentoParaConferir({ gateway: 'asaas', gatewayPaymentId: un.id, referencia: `arrematacao:${arrId}`, valor: valorHon, esperado, motivo: esperado <= 0 ? 'ja_quitado' : 'valor_acima_do_saldo' });
          return res.status(200).json({ ok: true, ignorado: 'honorario_valor_incompativel', conferencia: true });
        }
        const metodoReal = pagReal.billingType === 'PIX' ? 'pix_asaas' : pagReal.billingType === 'BOLETO' ? 'boleto_asaas' : 'cartao_asaas';
        const insRes = await fetch(`${SB_URL}/rest/v1/honorarios_recebimentos`, {
          method: 'POST',
          headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
          body: JSON.stringify({
            arrematacao_id: arrId, metodo: metodoReal, valor: valorHon, status: 'confirmado',
            justificativa: `Pago via ${pagReal.billingType || 'Asaas'} pelo link de honorários (Asaas)`
              + (taxaHonorario > 0 ? ` — taxa de R$ ${taxaHonorario.toFixed(2)} paga pelo cliente, fora do honorário` : ''),
            gateway_payment_id: un.id,
          }),
        });
        // Parcela irmã chegando junto: a UNIQUE de gateway_payment_id recusa a 2ª gravação → é duplicata, não falha.
        if (!insRes.ok && insRes.status === 409 && pagReal.installment) return res.status(200).json({ ok: true, duplicado: 'honorario_parcelamento' });
        if (!insRes.ok) {
          await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
          return res.status(502).json({ error: 'honorario_insert_falhou' });
        }
        try {
          const posRes = await fetch(`${SB_URL}/rest/v1/arrematacoes?id=eq.${arrId}&select=honorarios_status`, {
            headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` },
          });
          const [pos] = posRes.ok ? await posRes.json() : [];
          if (pos?.honorarios_status === 'pago') {
            const { enviarReciboHonorario } = await import('./_honorario-recibo.js');
            await enviarReciboHonorario(arrId);
          }
        } catch (e) { console.error('[asaas-webhook] recibo honorário falhou:', e?.message || e); }
        return res.status(200).json({ ok: true, honorario: { arrematacao_id: arrId, recebido: valorHon, taxa: taxaHonorario, saldo_restante: Math.max(0, esperado - valorHon) } });
      }
      if (mCobrancaAvulsa) {
        const cobId = mCobrancaAvulsa[1];
        if (pedidoPix) await anotar(pedidoPix, pagReal);
        const un = await unidadeServico();
        const valorCob = Math.round((un.valor - taxaAvulsa) * 100) / 100; // sem a taxa repassada
        const cobRes = await fetch(`${SB_URL}/rest/v1/cobrancas_avulsas?id=eq.${cobId}&select=id,valor,valor_pago_pix,status,gateway_payment_id`, {
          headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` },
        });
        if (!cobRes.ok) { // mesmo caso do honorário acima (04/10)
          console.error('[asaas-webhook] cobrança avulsa: leitura falhou', cobRes.status, cobId);
          await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
          return res.status(500).json({ error: 'cobranca_avulsa_leitura_falhou' });
        }
        const [cob] = await cobRes.json();
        if (!cob) return res.status(200).json({ ok: true, ignorado: 'cobranca_avulsa_nao_encontrada' });
        if (cob.status !== 'aberta') {
          const outro = String(cob.gateway_payment_id || '') !== un.id; // 19/10: ver mp-webhook
          if (outro) await registrarPagamentoParaConferir({ gateway: 'asaas', gatewayPaymentId: un.id, referencia: `cobranca:${cobId}`, valor: valorCob, esperado: 0, motivo: 'ja_quitado' });
          return res.status(200).json({ ok: true, ignorado: 'cobranca_avulsa_ja_paga', conferencia: outro });
        }
        if (String(cob.gateway_payment_id || '') === un.id) {
          return res.status(200).json({ ok: true, duplicado: 'cobranca_avulsa_mesmo_payment' });
        }
        const total = Number(cob.valor) || 0;
        const jaPagoPix = Number(cob.valor_pago_pix) || 0;
        const esperado = Math.max(0, Math.round((total - jaPagoPix) * 100) / 100);
        if (esperado <= 0 || valorCob <= 0 || valorCob > esperado + Math.max(1, esperado * 0.01)) {
          console.error('[asaas-webhook] cobranca_avulsa valor incompatível', { cobId, valor: valorCob, taxaAvulsa, esperado, total, jaPagoPix });
          await registrarPagamentoParaConferir({ gateway: 'asaas', gatewayPaymentId: un.id, referencia: `cobranca:${cobId}`, valor: valorCob, esperado, motivo: esperado <= 0 ? 'ja_quitado' : 'valor_acima_do_saldo' });
          return res.status(200).json({ ok: true, ignorado: 'cobranca_avulsa_valor_incompativel', conferencia: true });
        }
        const completou = valorCob >= esperado - Math.max(1, esperado * 0.01);
        // Trava otimista (pentest 19/12, #738 e): dois pagamentos parciais processados juntos (MP e Asaas,
        // ou fallback e cron) liam o mesmo valor_pago_pix e um sobrescrevia o outro. O PATCH só vale se o
        // valor e o status ainda são os lidos; senão 0 linhas → 502 e o gateway reentrega com o valor novo.
        const travaPix = cob.valor_pago_pix == null ? 'is.null' : `eq.${cob.valor_pago_pix}`;
        const patchRes = await fetch(`${SB_URL}/rest/v1/cobrancas_avulsas?id=eq.${cobId}&status=eq.aberta&valor_pago_pix=${travaPix}`, {
          method: 'PATCH',
          headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
          body: JSON.stringify(completou
            ? { status: 'paga', pago_em: new Date().toISOString(), gateway_payment_id: un.id, valor_pago_pix: pagReal.billingType === 'PIX' ? jaPagoPix + valorCob : jaPagoPix }
            : { valor_pago_pix: jaPagoPix + valorCob, gateway_payment_id: un.id }),
        });
        if (!patchRes.ok && patchRes.status === 409 && pagReal.installment) return res.status(200).json({ ok: true, duplicado: 'cobranca_avulsa_parcelamento' });
        if (!patchRes.ok) {
          await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
          return res.status(502).json({ error: 'cobranca_avulsa_patch_falhou' });
        }
        const linhasPix = await patchRes.json().catch(() => null);
        if (!Array.isArray(linhasPix) || !linhasPix.length) {
          console.error('[asaas-webhook] cobranca_avulsa mudou durante o processamento; gateway vai reentregar', { cobId });
          await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
          return res.status(502).json({ error: 'cobranca_avulsa_concorrente' });
        }
        return res.status(200).json({ ok: true, cobranca_avulsa: { id: cobId, pago: completou, saldo_restante: completou ? 0 : Math.max(0, esperado - valorCob) } });
      }
      // QR fixo que não é de nenhuma cobrança nossa: nunca passa pelo mapeamento valor → plano.
      const pixSolto = pagReal.billingType === 'PIX' && !extRef && !pagReal.subscription;
      const paraConferencia = () => registrarPagamentoParaConferir({ gateway: 'asaas', gatewayPaymentId: pagReal.id, referencia: 'pix_sem_cobranca', valor, esperado: null, motivo: 'pix_sem_cobranca' });
      if (pixSolto && pagReal.pixQrCodeId) {
        await paraConferencia();
        return res.status(200).json({ ok: true, conferencia: 'pix_sem_cobranca' });
      }
      const result = await processarConfirmado(contexto);
      // Pix mandado direto para a chave por quem não tem conta ligada: antes entrava no Asaas sem rastro aqui.
      if (pixSolto && result?.skipped === 'perfil_nao_encontrado') {
        await paraConferencia();
        return res.status(200).json({ ok: true, conferencia: 'pix_sem_cobranca' });
      }
      // RECORRÊNCIA ÚNICA (04/10, pendência 123): pagamento de ASSINATURA confirmado e plano ativo →
      // cancela as outras (MP e Asaas), mantendo esta. Substitui o cancelamento que o checkout fazia
      // ANTES do pagamento. Roda UMA vez por subscription e só se ela for a mais recente (travas no
      // helper — renovação ou evento atrasado da antiga não apaga a nova). Nunca derruba a confirmação.
      if (pagReal.subscription && result?.plano && !contexto.servico) {
        try {
          const cli = await buscarCliente({ gatewayCustomerId: custId, email: custEmail, gateway: 'asaas' });
          // custEmail vem sempre nulo (o Asaas manda `customer` como string): o helper busca o e-mail
          // da CONTA pelo userId — é o payer_email dos mandatos do MP.
          if (cli?.id) await cancelarOutrasRecorrencias({ userId: cli.id, email: custEmail, asaasCustomerId: custId, manterAsaasSubId: pagReal.subscription, manterPlano: contexto.planoReferencia || 'principal', origem: 'asaas-confirmado' });
        } catch (e) { console.error('[asaas-webhook] recorrência única:', e?.message || e); }
      }
      // Nota da assinatura paga pelo Asaas (22/12). Só grava na fila; desligado = no-op. Nunca lança.
      if (result?.plano && !contexto.servico) {
        try {
          const cliNota = await buscarCliente({ gatewayCustomerId: custId, email: custEmail, gateway: 'asaas' });
          const un = await unidadeServico();
          await registrarVendaAsaas({ id: un.id, user_id: cliNota?.id, plano: result.plano, valor: un.valor });
        } catch (e) { console.error('[asaas-webhook] nota fiscal:', e?.message || e); }
      }
      return res.status(200).json(result);
    }
    // 15/11 (bug bounty 07/11, achado 7): a guarda de TROCA ABANDONADA valia só para o vencimento (OVERDUE). A recusa
    // de cartão (REFUSED) da subscription NOVA de uma troca rebaixava quem segue pagando a antiga — e, com o Asaas
    // ilegível, devolvia 200 (o evento se perdia). Mesma guarda para os dois eventos.
    if (tipo === 'PAYMENT_OVERDUE' || tipo === 'PAYMENT_REFUSED') {
      // TROCA ABANDONADA NÃO REBAIXA QUEM PAGA (04/10, pendência 123 + 2 revisões): sem o
      // cancelamento antecipado no checkout, uma troca abandonada pelo Asaas deixa uma subscription
      // ACTIVE nunca paga — e o vencimento dela rebaixaria quem segue pagando a ANTIGA (e geraria
      // fatura vencida todo mês). Só vale quando o cliente TEM outra recorrência ativa: cliente novo
      // que atrasou o boleto segue o fluxo de sempre (a cobrança dele não é apagada).
      // Incerto (consulta falhou) ou apagar falhou → 500 para o Asaas reenviar; nunca rebaixa no escuro.
      if (pagReal.subscription) {
        const nuncaPaga = await assinaturaAsaasNuncaPaga(pagReal.subscription);
        if (nuncaPaga !== false) {
          // Perfil NÃO ENCONTRADO (null) não é incerteza: não há plano a proteger, segue o fluxo de
          // sempre. Só ERRO de leitura (buscarCliente lança) vira reentrega — senão seria laço eterno.
          let cliId = null, erroPerfil = null;
          try { cliId = (await buscarCliente({ gatewayCustomerId: custId, email: custEmail, gateway: 'asaas' }))?.id || null; }
          catch (e) { erroPerfil = e?.message || String(e); console.error('[asaas-webhook] overdue: perfil ilegível', erroPerfil); }
          const outra = erroPerfil ? { tem: false, erro: `perfil: ${erroPerfil}` }
            : cliId ? await temOutraRecorrenciaAtiva({ userId: cliId, asaasCustomerId: custId, excetoAsaasSubId: pagReal.subscription, plano: contexto.planoReferencia || 'principal' })
            : { tem: false, erro: null };
          if (nuncaPaga === null || outra.erro) {
            console.error('[asaas-webhook] overdue de subscription: situação incerta — reentrega', pagReal.subscription, outra.erro || 'pagamentos ilegíveis');
            await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
            return res.status(500).json({ error: tipo === 'PAYMENT_REFUSED' ? 'recusa_incerta' : 'overdue_incerto' });
          }
          if (outra.tem) {
            try { await apagarAssinaturaAsaas(pagReal.subscription); }
            catch (e) {
              console.error('[asaas-webhook] não removi subscription abandonada:', pagReal.subscription, e?.message || e);
              await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
              return res.status(500).json({ error: 'remocao_subscription_abandonada_falhou' });
            }
            console.log('[asaas-webhook] troca abandonada: subscription nunca paga removida, cliente mantido:', pagReal.subscription);
            return res.status(200).json({ ok: true, ignorado: 'troca_abandonada_removida' });
          }
        }
      }
    }
    if (tipo === 'PAYMENT_OVERDUE') {
      // Compra AVULSA de produto (curso/e-book) não é assinatura: boleto/pix não pago só deixa
      // a compra pendente. Sem este guard, o assinante em dia que abandonava um boleto de
      // produto caía em processarVencido → role rebaixado p/ explorador, inadimplente_desde,
      // plano_vencimento zerado e documentos com prazo de expiração. Os fluxos de confirmação,
      // chargeback e reembolso já separavam produto × plano; overdue/refused ficaram de fora.
      if (ehProduto) return res.status(200).json({ ok: true, ignorado: 'produto_vencido' });
      if (mHonorario) return res.status(200).json({ ok: true, ignorado: 'honorario_vencido' });
      if (mCobrancaAvulsa) return res.status(200).json({ ok: true, ignorado: 'cobranca_avulsa_vencido' });
      const result = await processarVencido(contexto);
      return res.status(200).json(result);
    }
    if (tipo === 'PAYMENT_REFUSED') {
      if (ehProduto) return res.status(200).json({ ok: true, ignorado: 'produto_recusado' });
      if (mHonorario) return res.status(200).json({ ok: true, ignorado: 'honorario_recusado' });
      if (mCobrancaAvulsa) return res.status(200).json({ ok: true, ignorado: 'cobranca_avulsa_recusado' });
      const result = await processarRecusado({
        ...contexto,
        motivo: pag?.refusedReason || 'PAYMENT_REFUSED',
      });
      return res.status(200).json(result);
    }
    // #669 (dono, 13/12): "se saiu da nossa conta, suspende". O chargeback recebido já bloqueia o valor no Asaas,
    // então a compra de produto é SUSPENSA na hora (acesso e comissões), marcada como disputa — e volta sozinha
    // se a loja ganhar (PAYMENT_AWAITING_CHARGEBACK_REVERSAL). Reembolso comum nunca volta por esse caminho.
    if (tipo === 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL' && ehProduto) {
      const alvo = await idEstornoProduto(extRef, pagReal);
      const result = alvo.erro ? { ok: false, erro: alvo.erro }
        : await rpcProduto('reativar_compra_produto', { p_gateway_payment_id: alvo.id });
      if (result && result.ok === false) {
        await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
        return res.status(502).json({ error: 'reativar_compra_produto_falhou', detalhe: result });
      }
      if (Number(result?.cortesia_a_revisar) > 0) {
        // O plano de cortesia que a compra dava não é recriado sozinho: a equipe confere.
        await registrarPagamentoParaConferir({ gateway: 'asaas', gatewayPaymentId: pagReal.id, referencia: `produto:${extRef}`, valor: Number(pagReal.value) || null, esperado: 0, motivo: 'chargeback_revertido_cortesia' });
      }
      return res.status(200).json({ ok: true, produto_reativado: result });
    }
    // Disputa ganha de ASSINATURA (13/12): devolve plano e comissões pela foto do chargeback. Honorário e
    // cobrança avulsa seguem sem reversão automática (não têm plano a devolver).
    if (tipo === 'PAYMENT_AWAITING_CHARGEBACK_REVERSAL' && !ehProduto && !mHonorario && !mCobrancaAvulsa) {
      try {
        const result = await processarChargebackRevertido(contexto);
        return res.status(200).json(result);
      } catch (e) {
        console.error('[asaas-webhook] reversão de chargeback falhou:', e?.message || e);
        await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
        return res.status(502).json({ error: 'chargeback_revertido_falhou' });
      }
    }
    if (EVENTOS_CHARGEBACK.includes(tipo)) {
      if (ehProduto) {
        const alvo = await idEstornoProduto(extRef, pagReal);
        const result = alvo.erro ? { ok: false, erro: alvo.erro }
          : await rpcProduto('chargeback_compra_produto', { p_gateway_payment_id: alvo.id });
        if (result && result.ok === false) {
          await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
          return res.status(502).json({ error: 'estornar_compra_produto_falhou', detalhe: result });
        }
        return res.status(200).json({ ok: true, produto_estorno: result });
      }
      if (mHonorario) {
        const r = await reverterHonorarioEstornado(mHonorario[1], 'chargeback', idServico);
        return res.status(200).json({ ok: true, honorario_estorno: r });
      }
      if (mCobrancaAvulsa) {
        const r = await reverterCobrancaAvulsaEstornada(mCobrancaAvulsa[1], 'chargeback', idServico);
        return res.status(200).json({ ok: true, cobranca_estorno: r });
      }
      const result = await processarChargeback({
        ...contexto,
        gatewaySubscriptionId: pag?.subscription || null,
        evento: tipo,
        motivo: pag?.chargeback?.reason || pag?.chargeback?.status || tipo,
        raw: event,
      });
      await registrarDevolucaoAsaas(idServico);
      return res.status(200).json(result);
    }
    // Reembolso (refund): estorna a comissão de rede e (no total) suspende o acesso.
    if (EVENTOS_REEMBOLSO_TOTAL.includes(tipo) || EVENTOS_REEMBOLSO_PARCIAL.includes(tipo)) {
      const parcial = EVENTOS_REEMBOLSO_PARCIAL.includes(tipo);
      if (ehProduto) {
        // Produto é one-shot: só estorna no reembolso TOTAL.
        if (parcial) return res.status(200).json({ ok: true, ignorado: 'reembolso_parcial_produto' });
        const alvo = await idEstornoProduto(extRef, pagReal);
        const result = alvo.erro ? { ok: false, erro: alvo.erro }
          : await rpcProduto('estornar_compra_produto', { p_gateway_payment_id: alvo.id });
        if (result && result.ok === false) {
          await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
          return res.status(502).json({ error: 'estornar_compra_produto_falhou', detalhe: result });
        }
        return res.status(200).json({ ok: true, produto_estorno: result });
      }
      if (mHonorario) {
        // Reembolso PARCIAL não desfaz o honorário sozinho, mas o dinheiro saiu: vai para a conferência (antes sumia sem rastro).
        if (parcial) {
          await registrarPagamentoParaConferir({ gateway: 'asaas_reembolso_parcial', gatewayPaymentId: pagReal.id, referencia: `arrematacao:${mHonorario[1]}`, valor: Number(pagReal.refundedValue ?? pagReal.value) || null, esperado: 0, motivo: 'reembolso_parcial' });
          return res.status(200).json({ ok: true, conferencia: 'honorario_reembolso_parcial' });
        }
        const r = await reverterHonorarioEstornado(mHonorario[1], 'reembolso', idServico);
        return res.status(200).json({ ok: true, honorario_estorno: r });
      }
      if (mCobrancaAvulsa) {
        if (parcial) {
          await registrarPagamentoParaConferir({ gateway: 'asaas_reembolso_parcial', gatewayPaymentId: pagReal.id, referencia: `cobranca:${mCobrancaAvulsa[1]}`, valor: Number(pagReal.refundedValue ?? pagReal.value) || null, esperado: 0, motivo: 'reembolso_parcial' });
          return res.status(200).json({ ok: true, conferencia: 'cobranca_avulsa_reembolso_parcial' });
        }
        const r = await reverterCobrancaAvulsaEstornada(mCobrancaAvulsa[1], 'reembolso', idServico);
        return res.status(200).json({ ok: true, cobranca_estorno: r });
      }
      const result = await processarReembolso({ ...contexto, suspender: !parcial });
      if (!parcial) await registrarDevolucaoAsaas(idServico);
      return res.status(200).json(result);
    }
    // Eventos ignorados (PAYMENT_CREATED, etc.)
    return res.status(200).json({ ok: true, ignored: tipo });
  } catch (e) {
    console.error('[asaas-webhook]', e.message);
    // O efeito falhou APÓS a marca de idempotência → desmarca para o Asaas reenviar
    // (senão o reenvio seria deduplicado e o efeito nunca completaria).
    await removerEventoProcessado({ gateway: 'asaas', gatewayPaymentId: pagReal.id, evento: tipo });
    return res.status(500).json({ error: 'Erro interno no webhook' });
  }
}
