// 15/12 (dono): o repasse é do líquido, nunca do bruto — nem quando o gateway não informa o líquido.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { baseComissao, liquidoMp, liquidoDaCobranca } from '../../api/_base-comissao.js';
console.error = () => {};
assert.equal(baseComissao({ valor: 89.9, valorLiquido: 85.42, gateway: 'mercadopago' }), 85.42);
assert.equal(baseComissao({ valor: 89.9, valorLiquido: null, gateway: 'mercadopago' }), 85.42, 'estimativa bate com o líquido real');
assert.ok(baseComissao({ valor: 6000, gateway: 'asaas' }) < 6000);
assert.equal(baseComissao({ valor: 0, gateway: 'asaas' }), 0);
assert.equal(liquidoMp({ transaction_details: { net_received_amount: 0 } }), null, 'reserva não capturada');
const mp = (metodo, bruto, liq, status = 'approved') => ({ status, dados_mp: { payment_method_id: metodo, transaction_amount: bruto, transaction_details: { net_received_amount: liq } } });
assert.equal(liquidoDaCobranca({ cob: { valor: 8000, valor_pago_pix: 0 }, pagamentosMp: [mp('master', 6551.47, 6225.21), mp('pix', 8000, 0, 'pending')] }), 6225.21);
assert.equal(liquidoDaCobranca({ cob: { valor: 6000, valor_pago_pix: 1000 }, pagamentosMp: [mp('pix', 1000, 990), mp('visa', 5000, 4751)] }), 5741, 'Pix + cartão somam');
assert.equal(liquidoDaCobranca({ cob: { valor: 6000, valor_pago_pix: 6000 }, asaas: { liquido: 5998.01, bruto: 6000, meio: 'PIX' } }), 5998.01);
assert.equal(liquidoDaCobranca({ cob: { valor: 6000, valor_pago_pix: 1000 }, asaas: { liquido: 4800, bruto: 5200, meio: 'CREDIT_CARD' } }), 5798.01, 'Pix parcial fora da leitura entra menos a tarifa');
assert.equal(liquidoDaCobranca({ cob: { valor: 10 }, pagamentosMp: [mp('visa', 10, 0)] }), undefined);
// Nenhum caminho pode voltar a cair no bruto.
for (const f of ['_webhook-core', 'mp-webhook', 'asaas-webhook', 'ativar-pro-anual', '_cobranca-avulsa-efeitos'])
  assert.ok(!/valorLiquido\w* \?\? /.test(readFileSync(new URL(`../../api/${f}.js`, import.meta.url), 'utf8')), `${f}: fallback para o bruto`);
console.log('comissao-sobre-o-liquido: ok');
