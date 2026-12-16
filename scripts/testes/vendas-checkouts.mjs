// Consolidação de vendas de todos os checkouts (api/_vendas-checkouts.js). Dados inventados.
import assert from 'node:assert/strict';
import { consolidarVendas, agruparParcelas, lerReferencia, idsDasReferencias } from '../../api/_vendas-checkouts.js';
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const agora = new Date('2026-12-16T12:00:00Z');
const pessoas = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [id(n), { nome: `Pessoa ${n}`, tel: '11999990000', email: `p${n}@x.com` }]));
const compra = (n, uid, extra = {}) => ({ id: id(n), user_id: id(uid), tipo: 'curso', produto: 'Curso X', valor: 397, status: 'pendente', criado_em: '2026-12-15T23:00:00Z', campanha: 'PALESTRA', ...extra });
const pay = (n, ref, extra = {}) => ({ id: `pay_${n}`, externalReference: ref, value: 397, status: 'PENDING', billingType: 'BOLETO', dueDate: '2026-12-18', dateCreated: '2026-12-15', bankSlipUrl: 'http://b', customer: 'cus_1', ...extra });
const roda = (base, pagamentos = [], mais = {}) => consolidarVendas({ base: { pessoas, planos: { top2: 'Investidor Pro' }, ...base }, pagamentos, agora, ...mais });
const de = (ls, n) => ls.find((l) => l.id === `produto:${id(n)}`);

// Referências de cada checkout
assert.equal(lerReferencia(id(1)).tipo, 'produto');
assert.deepEqual(lerReferencia(`${id(1)}|top2`), { tipo: 'plano', id: id(1), plano: 'top2' });
for (const s of [`honorario|${id(1)}|taxa:3.00`, `honorario:${id(1)}`]) assert.equal(lerReferencia(s).tipo, 'honorario');
for (const s of [`cobranca_avulsa|${id(1)}|taxa:3.00`, `cobranca:${id(1)}`]) assert.equal(lerReferencia(s).tipo, 'avulsa');
assert.equal(lerReferencia(null).tipo, 'outro');
assert.deepEqual(idsDasReferencias([{ externalReference: id(1) }, { externalReference: `honorario|${id(2)}` }, {}]), [id(1), id(2)]);

// 12 parcelas = uma venda com o valor total
const parc = Array.from({ length: 12 }, (_, i) => pay(`p${i}`, id(10), { installment: 'ins1', value: 41.06, status: 'CONFIRMED', billingType: 'CREDIT_CARD', dueDate: `2027-${String(i + 1).padStart(2, '0')}-15` }));
assert.equal(agruparParcelas(parc).length, 1);
assert.equal(agruparParcelas(parc)[0].valor, 492.72);

let ls = roda({
  compras: [compra(10, 1, { status: 'ativo', pago_em: '2026-12-15T23:10:00Z' }), compra(11, 2), compra(12, 3), compra(13, 4), compra(14, 5), compra(15, 2)],
  recusas: [{ id: 1, em: '2026-12-15T23:05:00Z', user_id: id(4), compra_id: id(13), motivo: 'sem limite' }, { id: 2, em: '2026-12-15T23:05:00Z', user_id: id(1), compra_id: id(10), motivo: 'x' }],
}, [...parc, pay('b', id(11)), pay('v', id(12), { dueDate: '2026-12-14' }), pay('pg', id(15), { status: 'RECEIVED' })]);
assert.equal(ls.length, 6);
assert.deepEqual([de(ls, 10).situacao, de(ls, 10).valor, de(ls, 10).parcelas, de(ls, 10).tentativas_recusadas], ['pago', 492.72, 12, 1]);
assert.deepEqual([de(ls, 11).situacao, de(ls, 11).meio, de(ls, 11).link, de(ls, 11).nome], ['aguardando', 'boleto', 'http://b', 'Pessoa 2']);
assert.equal(de(ls, 12).situacao, 'vencido');
assert.deepEqual([de(ls, 13).situacao, de(ls, 13).motivo], ['recusado', 'sem limite']);
assert.equal(de(ls, 14).situacao, 'nao_concluiu');
assert.equal(de(ls, 15).pago_sem_acesso, true);          // Asaas pago, compra pendente
assert.ok(!de(ls, 10).pago_sem_acesso);
assert.ok(ls.every((l) => l.checkout_nome === 'Página do curso (link de campanha)'));

// Planos: recusado + aprovado no mesmo dia = uma venda; renovação separada; mensalidade futura = agendada
const mp = (n, uid, status, em, extra = {}) => ({ id: n, user_id: id(uid), plano: 'top2', valor: 89.9, status, criado_em: em, tipo_meio: 'credit_card', ref: `${id(uid)}|top2`, meta: {}, ...extra });
ls = roda({ mp: [mp('1', 1, 'rejected', '2026-12-10T10:00:00Z', { motivo: 'fraude' }), mp('2', 1, 'approved', '2026-12-10T10:05:00Z'), mp('3', 2, 'approved', '2026-12-11T10:00:00Z', { renovacao: true }), mp('4', 3, 'rejected', '2026-12-11T10:00:00Z', { motivo: 'fraude' })] },
  [pay('s1', `${id(4)}|top2`, { subscription: 'sub1', billingType: 'CREDIT_CARD', dueDate: '2027-01-10', dateCreated: '2026-12-12' })], { assinaturas: { sub1: '2026-11-10' } });
const p = (u) => ls.filter((l) => l.user_id === id(u));
assert.deepEqual([p(1).length, p(1)[0].situacao, p(1)[0].tentativas_recusadas, p(1)[0].checkout], [1, 'pago', 1, 'planos']);
assert.equal(p(2)[0].checkout, 'renovacao');
assert.equal(p(3)[0].situacao, 'recusado');
assert.deepEqual([p(4)[0].situacao, p(4)[0].checkout], ['agendado', 'renovacao']);

// Avulsa, cartório, honorário, Inter, cobrança criada no painel e compra fora do banco
ls = roda({
  avulsas: [{ id: id(20), descricao: 'Assessoria', valor: 8000, status: 'paga', criado_em: '2026-12-01', nome: 'Fulano' }, { id: id(21), descricao: 'Registro', valor: 1000, status: 'aberta', cartorio: true, criado_em: '2026-12-02' }],
  inter: [{ cobranca_id: id(21), situacao: 'A_RECEBER', valor: 1000, vencimento: '2026-12-20', criado_em: '2026-12-02' }],
  arrematacoes: [{ id: id(30), user_id: id(1), titulo: 'Casa' }],
}, [pay('h', `honorario|${id(30)}`), pay('d', null, { description: 'Manual', customer: 'cus_9' }), pay('o', id(99))], { clientes: { cus_9: { name: 'Cliente Nove' } } });
const g = (c) => ls.find((l) => l.checkout === c);
assert.deepEqual([g('avulsa').situacao, g('avulsa').nome], ['pago', 'Fulano']);
assert.deepEqual([g('cartorio').situacao, g('cartorio').gateway], ['aguardando', 'Banco Inter']);
assert.deepEqual([g('honorario').nome, g('honorario').produto], ['Pessoa 1', 'Honorário de êxito: Casa']);
assert.ok(ls.some((l) => l.nome === 'Cliente Nove' && l.checkout_nome === 'Criada direto no gateway'));
assert.ok(ls.some((l) => l.checkout_nome === 'Sem registro no app'));

// Recusa resolvida por compra paga depois não conta como venda a recuperar
ls = roda({ compras: [compra(40, 1), compra(41, 1, { status: 'ativo', criado_em: '2026-12-16T01:00:00Z', pago_em: '2026-12-16T01:05:00Z' })], recusas: [{ id: 9, em: '2026-12-15T23:30:00Z', user_id: id(1), compra_id: id(40), motivo: 'm' }] });
assert.equal(de(ls, 40), undefined);                     // entrou na linha paga, sem duplicar
assert.deepEqual([ls.length, de(ls, 41).tentativas_recusadas], [1, 1]);
// Recusado num gateway e aprovado no outro no mesmo dia (o Asaas só manda o dia) = UMA venda, recuperada pelo sistema
ls = roda({ mp: [mp('9', 5, 'rejected', '2026-11-18T14:43:53Z', { motivo: 'fraude' })] }, [pay('as', `${id(5)}|top2`, { subscription: 'sub9', status: 'CONFIRMED', billingType: 'CREDIT_CARD', dateCreated: '2026-11-18', clientPaymentDate: '2026-11-18', value: 89.9 })], { assinaturas: { sub9: '2026-11-18' } });
assert.deepEqual([ls.length, ls[0].situacao, ls[0].gateway, ls[0].recuperada_de, ls[0].tentativas_recusadas], [1, 'pago', 'Asaas', 'Mercado Pago', 1]);
// Recusa de um mês não some no pagamento do mês seguinte
assert.equal(roda({ mp: [mp('r', 1, 'rejected', '2026-10-06T10:00:00Z', { renovacao: true }), mp('s', 1, 'approved', '2026-11-06T10:00:00Z', { renovacao: true })] }).length, 2);
// Honorário quitado por fora: Pix vencido não é dívida. E link avulso acha o WhatsApp pelo e-mail do cadastro.
ls = roda({ arrematacoes: [{ id: id(60), user_id: id(1), titulo: 'Casa', quitado: true }], avulsas: [{ id: id(61), descricao: 'Link', valor: 10, status: 'paga', criado_em: '2026-12-01', nome: 'P2', email: 'P2@x.com' }] }, [pay('hq', `honorario|${id(60)}`, { dueDate: '2026-12-01' })]);
assert.equal(ls.find((l) => l.checkout === 'honorario').resolvido, true);
assert.equal(ls.find((l) => l.checkout === 'avulsa').telefone, '11999990000');
// Mesma operação por dois caminhos: Pix do honorário venceu e o valor entrou numa cobrança criada à mão = UMA linha
const hon = { arrematacoes: [{ id: id(62), user_id: id(1), titulo: 'Casa', quitado: true }], mp: [{ id: 'mh', valor: 500, status: 'cancelled', detalhe: 'expired', criado_em: '2026-12-01T19:22:00Z', metodo: 'pix', ref: `honorario:${id(62)}`, meta: {} }] };
const manual = (extra) => pay('mn', null, { description: 'Saldo [manual]', value: 500, status: 'CONFIRMED', billingType: 'CREDIT_CARD', dateCreated: '2026-12-01', clientPaymentDate: '2026-12-01', ...extra });
const cli = { clientes: { cus_1: { name: 'Pessoa 1', email: 'P1@x.com' } } };
ls = roda(hon, [manual()], cli);
assert.deepEqual([ls.length, ls[0].situacao, ls[0].produto, ls[0].checkout_nome, ls[0].gateway, ls[0].user_id], [1, 'pago', 'Honorário de êxito: Casa', 'Página do honorário', 'Asaas', id(1)]);
// …mas outro valor, outra pessoa ou outro mês continuam sendo vendas separadas
assert.equal(roda(hon, [manual({ value: 501 })], cli).length, 2);
assert.equal(roda(hon, [manual()], { clientes: { cus_1: { name: 'Outra', email: 'o@x.com' } } }).length, 2);
assert.equal(roda(hon, [manual({ dateCreated: '2026-10-01', clientPaymentDate: '2026-10-01' })], cli).length, 2);
// Link avulso baixado à mão + a cobrança que de fato pagou = o mesmo dinheiro, uma vez só
assert.equal(roda({ avulsas: [{ id: id(63), descricao: 'Assessoria', valor: 500, status: 'paga', criado_em: '2026-12-01', pago_em: '2026-12-02', nome: 'Pessoa 1' }] }, [manual()], cli).length, 1);
// Conta de teste e equipe marcadas
assert.equal(roda({ compras: [compra(50, 1)], contas_teste: [id(1)] })[0].interno, true);
assert.deepEqual(roda({}), []);
console.log('vendas-checkouts: ok');
