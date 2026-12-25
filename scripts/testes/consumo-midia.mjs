// Teste do consumo de mídia que a holding lê (api/_consumo-midia.js).
import assert from 'node:assert/strict';
import { diasDoMes, montarConsumo } from '../../api/_consumo-midia.js';

assert.deepEqual(diasDoMes('2026-12'), { de: '2026-12-01', ate: '2026-12-31' });
assert.deepEqual(diasDoMes('2028-02'), { de: '2028-02-01', ate: '2028-02-29' });
for (const ruim of ['2026-13', '12/2026', '', null]) assert.equal(diasDoMes(ruim), null);

const base = { competencia: '2026-12', canal: 'Meta Ads' };
const linhas = [
  { data: '2026-12-24', campanha: 'b', gasto: '40.10' },
  { data: '2026-12-24', campanha: 'a', gasto: '10.25' },
  { data: '2026-12-01', campanha: 'a', gasto: 0.1 },
  { data: '2026-12-25', campanha: 'b', gasto: '5.00' },   // dia da coleta, ainda correndo: fica de fora
];
const parcial = montarConsumo({ ...base, linhas, coletadoEm: '2026-12-25T08:10:10Z' });
assert.equal(parcial.apurado_ate, '2026-12-24');
assert.equal(parcial.mes_completo, false);
assert.deepEqual(parcial.dias, [{ data: '2026-12-01', valor: 0.1 }, { data: '2026-12-24', valor: 50.35 }]);
assert.deepEqual(parcial.resumo, { dias: 2, total: 50.45 });
assert.ok(!JSON.stringify(parcial).includes('campanha'));

// fuso: 02h UTC do dia 1º ainda é dia 31 em Brasília, então o mês não fechou
assert.equal(montarConsumo({ ...base, linhas, coletadoEm: '2027-01-01T02:00:00Z' }).apurado_ate, '2026-12-30');
const cheio = montarConsumo({ ...base, linhas, coletadoEm: '2027-01-05T08:00:00Z' });
assert.equal(cheio.apurado_ate, '2026-12-31');
assert.equal(cheio.mes_completo, true);
assert.equal(cheio.resumo.total, 55.45);

// mês sem veiculação é zero APURADO; mês que a coleta não alcançou não tem apuração
const semGasto = montarConsumo({ ...base, linhas: [], coletadoEm: '2027-01-05T08:00:00Z' });
assert.deepEqual([semGasto.resumo.total, semGasto.mes_completo], [0, true]);
assert.equal(montarConsumo({ ...base, linhas: [], coletadoEm: '2026-11-30T08:00:00Z' }).apurado_ate, null);

// falha não vira zero
assert.throws(() => montarConsumo({ ...base, linhas, coletadoEm: null }), /última coleta/);
assert.throws(() => montarConsumo({ ...base, linhas: [{ data: '2026-12-02', gasto: null }], coletadoEm: '2026-12-25T08:00:00Z' }), /ilegível/);
console.log('consumo-midia: ok');
