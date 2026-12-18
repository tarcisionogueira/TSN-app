// TAXA DO MEIO DE PAGAMENTO REPASSADA AO CLIENTE NO HONORÁRIO DE ÊXITO (30/09, decisão do dono).
//
// Uma regra só para a TELA (src/pages/PagarHonorario.jsx mostra o total) e para o SERVIDOR
// (api/mp-checkout.js e api/asaas.js cobram o total; os webhooks descontam a taxa ao dar baixa) —
// se as duas pontas calculassem separado, o cliente veria um valor e pagaria outro.
//
// O honorário LÍQUIDO que o BidPro recebe continua exatamente o saldo devido; a taxa vai POR CIMA:
//  · boleto: tarifa FIXA por boleto pago → soma direta. Mercado Pago e Asaas cobram o mesmo
//    R$ 3,49 (07/10). ROTEAMENTO AUTOMÁTICO (07/10, decisão do dono): até R$ 100 mil (teto do boleto
//    MP, testado em 30/09) vai pelo MP, que credita mais rápido; acima, pelo Asaas (R$ 500 mil testado).
//  · cartão (Mercado Pago): tarifa PERCENTUAL sobre o total cobrado → "gross-up": total tal que
//    total − total×pct = saldo. Somar pct×saldo ficaria alguns reais abaixo em honorário alto.
//    2,48% = taxa MEDIDA nos cartões aprovados à vista (mp_pagamentos.fee_details, 30/09). Juros de
//    parcelamento acima do sem-juros já são do cliente pelo próprio MP — não entram aqui.
//  · cartão (Asaas, reserva quando o MP recusa): 2,99% + R$ 0,49 (tabela pública).
// Pix saiu dos honorários (decisão do dono, 30/09).
export const TAXA_BOLETO_ASAAS = 3.49;
export const TAXA_CARTAO_MP_PCT = 2.48;
export const TAXA_CARTAO_ASAAS = { pct: 2.99, fixo: 0.49 };

const paraCima = (v) => Math.ceil(Math.round(v * 1000) / 10) / 100; // arredonda PARA CIMA no centavo (nunca recebe menos)
const r2 = (v) => Math.round(v * 100) / 100;

export const TAXA_BOLETO_MP = 3.49;
// Teto do boleto MP via API (30/09: R$ 100.000 emitido, R$ 200.000 recusado com 4037). Comparado com o
// TOTAL cobrado (honorário + taxa), que é o transaction_amount que o MP valida.
export const TETO_BOLETO_MP = 100000;
// Teto do boleto ASAAS (30/09: R$ 500 mil emitido em produção). ACIMA dele não há boleto: o honorário vai por
// Pix estático da conta (api/honorario-pix.js) e a baixa sai da conciliação do extrato (11/12, dono).
export const TETO_BOLETO_ASAAS = 500000;
export const honorarioSoPorPix = (saldo) => Number(saldo) > TETO_BOLETO_ASAAS;

// Qual gateway emite o boleto deste saldo. Uma regra só para a tela e para o servidor.
export function gatewayDoBoleto(saldo) {
  return honorarioComTaxa(saldo, 'boleto_mp').total <= TETO_BOLETO_MP ? 'mp' : 'asaas';
}

// meio: 'boleto_mp' | 'boleto_asaas' | 'cartao_mp' | 'cartao_asaas'
//
// 21/10 (decisão do dono, substitui a de 30/09): "nos honorários as taxas de cartão a partir de 2× já são do
// cliente; boleto e crédito à vista não há custo adicional". Boleto e cartão 1× → o cliente paga só o saldo
// (taxa 0, a tarifa fica com o BidPro). Parcelado de 2× em diante: os JUROS do parcelamento são do cliente
// pelo próprio gateway (PagamentoServico com parcelasSemJuros=1) — por isso nada é somado aqui. Os cálculos
// de gross-up abaixo ficam em REPASSAR_TAXA_DO_MEIO=false, prontos se a regra voltar.
const REPASSAR_TAXA_DO_MEIO = false;
export function honorarioComTaxa(saldo, meio) {
  const h = r2(Number(saldo) || 0);
  if (!(h > 0)) return { honorario: 0, taxa: 0, total: 0 };
  if (!['boleto_mp', 'boleto_asaas', 'cartao_mp', 'cartao_asaas', 'pix_mp'].includes(meio)) throw new Error(`meio de pagamento desconhecido: ${meio}`);
  // Pix (volta em 07/11): à vista, sem custo para o cliente em qualquer regra.
  if (!REPASSAR_TAXA_DO_MEIO || meio === 'pix_mp') return { honorario: h, taxa: 0, total: h };
  let total;
  if (meio === 'boleto_asaas') total = r2(h + TAXA_BOLETO_ASAAS);
  else if (meio === 'boleto_mp') total = r2(h + TAXA_BOLETO_MP);
  else if (meio === 'cartao_mp') total = paraCima(h / (1 - TAXA_CARTAO_MP_PCT / 100));
  else if (meio === 'cartao_asaas') total = paraCima((h + TAXA_CARTAO_ASAAS.fixo) / (1 - TAXA_CARTAO_ASAAS.pct / 100));
  else throw new Error(`meio de pagamento desconhecido: ${meio}`);
  return { honorario: h, taxa: r2(total - h), total };
}

// CARTÃO PARCELADO PELO ASAAS (11/12, dono: "toda cobrança pelo Asaas, parcelado no cartão").
// Mesma regra de 21/10: à vista o cliente paga só o valor; de 2× em diante (ou acima das parcelas sem juros
// negociadas na cobrança) a TARIFA do Asaas daquela faixa é do cliente, somada por cima (gross-up), para o
// BidPro receber o valor cheio. Faixas da tabela pública do Asaas (as mesmas de gateway_taxas, sem
// antecipação). Uma conta só para a tela e para o servidor (api/asaas.js, criar_cobranca_fallback).
export const TAXA_CARTAO_ASAAS_PARCELADO = { ate6: 3.49, ate12: 3.99, fixo: 0.49 };
export const MAX_PARCELAS_ASAAS = 12;
export function cartaoAsaasComTaxa(valor, parcelas, semJurosAte = 1) {
  const base = r2(Number(valor) || 0);
  const n = Math.min(Math.max(1, Math.floor(Number(parcelas) || 1)), MAX_PARCELAS_ASAAS);
  if (!(base > 0)) return { base: 0, parcelas: n, taxa: 0, total: 0, parcela: 0 };
  let total = base;
  if (n > Math.max(1, Number(semJurosAte) || 1)) {
    const pct = n <= 6 ? TAXA_CARTAO_ASAAS_PARCELADO.ate6 : TAXA_CARTAO_ASAAS_PARCELADO.ate12;
    total = paraCima((base + TAXA_CARTAO_ASAAS_PARCELADO.fixo) / (1 - pct / 100));
  }
  return { base, parcelas: n, taxa: r2(total - base), total, parcela: r2(total / n) };
}

/**
 * Cartão parcelado de CURSO com juro repassado (18/12, dono: a pessoa escolhe em quantas vezes).
 * O cadastro guarda só o acréscimo do parcelamento MÁXIMO (`cartao_acrescimo_pct` em `cartao_parcelas`).
 * Dele sai a taxa mensal da tabela Price (PPA7D: 397 → 12x de 41,06 = 3,49% a.m.), e cada número de
 * parcelas usa essa mesma taxa: 1x = preço à vista, sem juro. Regra ÚNICA: tela, Asaas e Mercado Pago.
 */
export function cartaoCursoParcelado(valor, parcelas, parcelasMax, acrescimoPctMax) {
  const base = r2(Number(valor) || 0);
  const max = Math.max(1, Math.floor(Number(parcelasMax) || 1));
  const n = Math.min(Math.max(1, Math.floor(Number(parcelas) || max)), max);
  const pct = Number(acrescimoPctMax) || 0;
  if (!(base > 0) || n === 1 || max === 1 || !(pct > 0)) return { parcelas: n, total: base, parcela: r2(base / n) };
  // Taxa mensal i tal que a parcela Price em `max` vezes dá base*(1+pct)/max (bisseção; função monótona em i).
  const alvo = (1 + pct / 100) / max;
  let lo = 0, hi = 1;
  for (let k = 0; k < 80; k++) {
    const i = (lo + hi) / 2;
    if (i / (1 - (1 + i) ** -max) < alvo) lo = i; else hi = i;
  }
  const i = (lo + hi) / 2;
  const parcela = r2(base * i / (1 - (1 + i) ** -n));
  return { parcelas: n, total: r2(parcela * n), parcela };
}
