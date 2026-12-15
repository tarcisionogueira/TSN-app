/**
 * BASE DA COMISSÃO = LÍQUIDO, sempre (15/12, dono: "o repasse é do líquido e não do bruto").
 *
 * Até 15/12 cada chamador caía no BRUTO quando o gateway não informava o líquido — e as reconciliações nem o
 * informavam. Agora, sem o líquido real, a base é o valor menos a tarifa do gateway (nunca o bruto), e o log diz.
 * Produto avulso tem a mesma rede no banco: confirmar_compra_produto().
 */
const TARIFA = { mercadopago: { pct: 4.98, fixo: 0 }, asaas: { pct: 3.99, fixo: 0.49 } }; // cartão, medidas em gateway_taxas
const r2 = (v) => Math.round(v * 100) / 100;

export function baseComissao({ valor, valorLiquido, gateway, ref = '' }) {
  const bruto = Number(valor) || 0;
  const liq = Number(valorLiquido) || 0;
  if (liq > 0) return liq;
  if (bruto <= 0) return 0;
  const t = TARIFA[gateway] || TARIFA.mercadopago;
  const est = r2(Math.max(0, bruto - bruto * t.pct / 100 - t.fixo));
  console.error(`[comissao] líquido não informado por ${gateway} (${ref}): base estimada ${est} de ${bruto}`);
  return est;
}

/** Líquido de um pagamento do Mercado Pago (objeto da API); null quando não veio. */
export function liquidoMp(p) {
  const v = Number(p?.transaction_details?.net_received_amount);
  return v > 0 ? v : null;
}

/**
 * Líquido de uma cobrança avulsa que pode ter sido paga em duas partes (Pix + cartão). Soma os pagamentos do MP desta
 * cobrança com o do Asaas e, se um Pix parcial não aparece em nenhum dos dois, soma o valor dele menos R$ 1,99.
 * Devolve undefined quando falta o líquido de alguma parte conhecida — aí vale a estimativa de baseComissao.
 */
export function liquidoDaCobranca({ cob, pagamentosMp = [], asaas = null }) {
  const aprovados = pagamentosMp.filter((p) => p.status === 'approved');
  let total = 0, pixVisto = 0;
  for (const p of aprovados) {
    const l = liquidoMp(p.dados_mp);
    if (l == null) return undefined;
    total += l;
    if (p.dados_mp?.payment_method_id === 'pix') pixVisto += Number(p.dados_mp.transaction_amount) || 0;
  }
  if (asaas) {
    if (!(asaas.liquido > 0)) return undefined;
    total += asaas.liquido;
    if (asaas.meio === 'PIX') pixVisto += Number(asaas.bruto) || 0;
  }
  if (!(total > 0)) return undefined;
  const pixFora = (Number(cob.valor_pago_pix) || 0) - pixVisto;
  if (pixFora > 1) total += pixFora - 1.99;
  return r2(total);
}
