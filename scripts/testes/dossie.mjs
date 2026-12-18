// Confere a calculadora do Dossiê contra o exemplo de Hortolândia do documento da especificação.
import assert from 'node:assert/strict';
import { calcularOperacao, lanceMaximo, progressoPerfil, parteDaAula } from '../../src/utils/dossie.js';

const c = { lance: 149627.52, comissao_pct: 5, itbi_pct: 2, registro: 3000, advogado: 5000, desocupacao: 5000,
  reforma: 20000, condominio_mensal: 600, meses: 8, dividas: 0, venda: 285000, corretagem_pct: 5, imposto_pct: 15 };
const r = calcularOperacao(c);
const perto = (a, b, tol = 0.02) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
perto(r.comissao, 7481.38); perto(r.itbi, 2992.55);
perto(r.total, 197901.45); perto(r.lucroBruto, 72848.55);
perto(r.imposto, 10927.28); perto(r.lucro, 61921.27);
perto(r.margem, 31.29, 0.01);
perto(r.aVista, 168101.45); perto(r.parcelado.parcela, 3740.69);
const lm = lanceMaximo(c, 30);
assert.ok(calcularOperacao(c, lm).margem >= 30 && calcularOperacao(c, lm + 100).margem < 30, `lance máximo ${lm}`);
console.log('lance máximo do exemplo:', lm);
assert.equal(progressoPerfil({}).pct, 0);
assert.deepEqual(progressoPerfil({ capital_disponivel: 1, cidades_interesse: [{}], tipos_imovel: ['casa'],
  perfil_investidor: 'revenda', formas_pagamento: ['a_vista'], primeiro_lance_prazo: '3m' }), { pct: 86, falta: ['o que mais te preocupa'] });
assert.equal(parteDaAula(4), 3); assert.equal(parteDaAula(7), 5);
console.log('ok — dossie');

// Venda com a premissa do relatório (18/12): mercado menos 10%; uso próprio sem desconto; sem mercado, sem venda.
{
  const { vendaPretendida } = await import('../../src/utils/dossie.js');
  assert.equal(vendaPretendida(634004, 'revenda'), 570604);
  assert.equal(vendaPretendida(634004, undefined), 570604);
  assert.equal(vendaPretendida(634004, 'uso_proprio'), 634004);
  assert.equal(vendaPretendida(null, 'revenda'), null);
  console.log('ok — venda com a premissa do relatório');
}
