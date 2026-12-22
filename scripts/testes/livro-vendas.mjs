// Teste do livro de vendas (api/_livro-vendas.js): dedup entre fontes, conta de teste fora, divisão e resumo.
import assert from 'node:assert/strict';
import { intervaloDoMes, montarLivro } from '../../api/_livro-vendas.js';

assert.deepEqual(intervaloDoMes('2026-12'), { desde: '2026-12-01T03:00:00.000Z', ate: '2027-01-01T03:00:00.000Z' });
assert.equal(intervaloDoMes('2026-13'), null);
assert.equal(intervaloDoMes('12/2026'), null);

const cfg = { composicoes: { 'curso:c1': { servico: 70, livro: 30 }, 'plano:top2': { servico: 100 } } };
const REAL = 'u-real', TESTE = 'u-teste';
const livro = montarLivro({
  competencia: '2026-12', cfg,
  parcelamentosAsaas: { pay_p1: { id: 'inst_1', parcelas: Array.from({ length: 12 }, (_, i) => ({ id: i ? `pay_p${i + 1}` : 'pay_p1', valor: 41.06 })) } },
  pagamentoDaAvulsa: { '780': { banco: 'Mercado Pago', valor: 280 } }, nomes: { [REAL]: 'Cliente Real' }, contasTeste: new Set([TESTE]),
  compras: [
    { id: 'k1', user_id: REAL, produto_tipo: 'curso', produto_id: 'c1', valor: 100, valor_liquido: 95, status: 'ativo', pago_em: '2026-12-03T10:00:00Z', gateway: 'mercadopago', gateway_payment_id: 555 },
    { id: 'k3', user_id: REAL, produto_tipo: 'curso', produto_id: 'c1', valor: 397, status: 'ativo', pago_em: '2026-12-17T22:59:00Z', gateway: 'asaas', gateway_payment_id: 'pay_p1' },
    { id: 'k2', user_id: TESTE, produto_tipo: 'curso', produto_id: 'c1', valor: 100, status: 'ativo', pago_em: '2026-12-04T10:00:00Z', gateway: 'asaas' },
  ],
  mps: [
    { mp_payment_id: 555, user_id: REAL, valor: 100, status: 'approved' },                    // é a compra k1: não repete
    { mp_payment_id: 777, user_id: REAL, plano_key: 'top2', valor: 89.9, status: 'approved', aprovado_em: '2026-12-05T10:00:00Z' },
    { mp_payment_id: 778, user_id: REAL, plano_key: 'top2', valor: 89.9, status: 'refunded', criado_em: '2026-12-06T10:00:00Z' },
    { mp_payment_id: 779, user_id: REAL, plano_key: 'top2', valor: 89.9, status: 'rejected', criado_em: '2026-12-06T11:00:00Z' },
    { mp_payment_id: 780, user_id: null, valor: 280, status: 'approved', cobranca_id: 'av1', criado_em: '2026-12-07T10:00:00Z' }, // é a avulsa
    { mp_payment_id: 781, user_id: null, valor: 500, status: 'approved', cobranca_id: 'av-de-outro-mes', criado_em: '2026-12-07T11:00:00Z' }, // cobrança paga em outro mês: não vira venda aqui
  ],
  avulsas: [{ id: 'av1', descricao: 'Honorário', valor: 300, destinatario_nome: 'Fulano', pago_em: '2026-12-07T10:00:00Z', gateway_payment_id: '780' }],
  notas: [
    { origem: 'compra', origem_id: 'k1', tipo: 'servico', valor: 70, status: 'emitida', ambiente: 'producao', numero: '12' },
    { origem: 'compra', origem_id: 'k1', tipo: 'produto', valor: 30, status: 'pendente', ambiente: 'producao' },
    { origem: 'asaas', origem_id: 'pay_1', user_id: REAL, chave: 'plano:top2', tipo: 'servico', valor: 89.9, status: 'pendente', ambiente: 'producao', created_at: '2026-12-08T10:00:00Z' },
    { origem: 'asaas', origem_id: 'pay_2', user_id: TESTE, chave: 'plano:top2', tipo: 'servico', valor: 89.9, status: 'pendente', ambiente: 'homologacao', created_at: '2026-12-08T11:00:00Z' },
  ],
});
const por = Object.fromEntries(livro.vendas.map((v) => [`${v.origem}|${v.id}`, v]));
assert.deepEqual(Object.keys(por).sort(), ['asaas|pay_1', 'avulsa|av1', 'compra|k1', 'compra|k3', 'mp|777', 'mp|778'].sort());
// parcelado no Asaas: as 12 parcelas viram chaves da mesma venda, e o acréscimo pago pelo cliente fica à parte
assert.equal(por['compra|k3'].chaves_holding.length, 12);
assert.equal(por['compra|k3'].chaves_holding[11], 'bidpro|Asaas|pay_p12');
assert.equal(por['compra|k3'].total_pago, 492.72);
assert.equal(por['compra|k3'].juros_cliente, 95.72);
assert.deepEqual(por['compra|k1'].chaves_holding, ['bidpro|Mercado Pago|555']);
assert.equal(por['compra|k1'].total_pago, 100);
assert.equal(por['compra|k1'].chave_holding, 'bidpro|Mercado Pago|555');
assert.deepEqual(por['compra|k1'].divisao, { servico: 70, publicacoes: [{ publicacao: 'livro', valor: 30 }] });
assert.equal(por['compra|k1'].notas.length, 2);
assert.equal(por['mp|778'].situacao, 'devolvida');
assert.equal(por['avulsa|av1'].chave_holding, 'bidpro|Mercado Pago|780');
assert.equal(por['avulsa|av1'].valor_no_gateway, 280);
assert.equal(por['asaas|pay_1'].chave_holding, 'bidpro|Asaas|pay_1');
assert.equal(livro.resumo.vendas, livro.vendas.length);
assert.equal(livro.resumo.pagas, 5);
assert.equal(livro.resumo.bruto_pago, 100 + 89.9 + 300 + 89.9 + 397);
assert.equal(livro.resumo.juros_cliente, 95.72);
assert.equal(livro.resumo.servico, 437.8);
assert.equal(livro.resumo.publicacoes, 149.1);
assert.equal(livro.resumo.com_nota_emitida, 1);
assert.equal(livro.resumo.sem_nota, 4);
// sem configuração: divisão nula, nada inventado
const semCfg = montarLivro({ competencia: '2026-12', cfg: null, nomes: {}, contasTeste: new Set(), compras: [{ id: 'k9', user_id: REAL, produto_tipo: 'curso', produto_id: 'c1', valor: 50, status: 'ativo', pago_em: '2026-12-01T12:00:00Z', gateway: 'asaas', gateway_payment_id: 'x' }], mps: [], avulsas: [], notas: [] });
assert.equal(semCfg.vendas[0].divisao, null);
assert.equal(semCfg.resumo.sem_divisao, 1);
console.log('ok: livro-vendas');
