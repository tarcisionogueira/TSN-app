// #279 (01/12): as duas praças do feed da BAYIT — a vigente e a seguinte, com o fim de cada uma (lote 796 real).
import assert from 'node:assert/strict';
import { pracasDoFeed as f } from '../lib/bayit-pracas.mjs';

const p796 = [
  { startDate: '2027-01-25T14:00:00', endDate: '2027-01-28T14:00:00', rate: 115837.34 },
  { startDate: '2027-01-28T14:01:00', endDate: '2027-02-17T14:00:00', rate: 69502.40 },
];
const antes = Date.parse('2026-12-01T12:00:00-03:00');
assert.deepEqual(f(p796, 115837.34, antes), {
  valorMinimo: 115837.34, valorMinimo2: 69502.40, dataLeilao: '2027-01-25', dataLeilao2: '2027-01-28T14:01:00-03:00',
  praca1Fim: '2027-01-28T14:00:00-03:00', praca2Fim: '2027-02-17T14:00:00-03:00',
});
// Depois do fim da 1ª: a 2ª vira a vigente (lance mínimo cai), sem "seguinte".
const durante2a = f(p796, 115837.34, Date.parse('2027-02-01T10:00:00-03:00'));
assert.equal(durante2a.valorMinimo, 69502.40);
assert.equal(durante2a.valorMinimo2, null);
assert.equal(durante2a.dataLeilao, '2027-01-28');
assert.equal(durante2a.praca2Fim, '2027-02-17T14:00:00-03:00');
// Ano digitado errado no feed (casos reais de 01/12): a ORDEM do feed manda.
const p762 = f([{ startDate: '2027-01-25T14:00:00', endDate: '2027-01-28T14:00:00', rate: 25527.4 },
  { startDate: '2024-01-28T14:01:00', endDate: '2027-02-17T14:00:00', rate: 15316.44 }], 25527.4, antes);
assert.equal(p762.valorMinimo, 25527.4); assert.equal(p762.dataLeilao, '2027-01-25');
assert.equal(p762.dataLeilao2, '2027-01-28T14:00:00-03:00');   // início "2024" vira o fim da 1ª praça
const p641 = f([{ startDate: '2027-01-25T14:00:00', endDate: '2027-01-28T14:00:00', rate: 315903 },
  { startDate: '2027-01-28T14:01:00', endDate: '2026-02-17T14:00:00', rate: 157951.5 }], 315903, antes);
assert.equal(p641.valorMinimo, 315903); assert.equal(p641.valorMinimo2, 157951.5); assert.equal(p641.praca2Fim, null);
const p773 = f([{ startDate: '2026-11-09T14:00:00', endDate: '2026-09-12T14:00:00', rate: 2500000 }], 2500000, antes);
assert.equal(p773.dataLeilao, '2026-11-09'); assert.equal(p773.praca1Fim, null);
// Praça única.
const u = f([{ startDate: '2027-01-26T10:00:00', endDate: '2027-02-10T10:00:00', rate: 500000 }], 600000, antes);
assert.equal(u.valorMinimo, 500000); assert.equal(u.valorMinimo2, null); assert.equal(u.praca2Fim, null);
assert.equal(u.praca1Fim, '2027-02-10T10:00:00-03:00');
// Sem data nenhuma: o comportamento antigo (menor valor, sem data).
assert.deepEqual(f([{ startDate: '', rate: 90 }, { startDate: '', rate: 70 }], 100, antes),
  { valorMinimo: 70, valorMinimo2: null, dataLeilao: null, dataLeilao2: null, praca1Fim: null, praca2Fim: null });
console.log('ok — BAYIT: praça vigente + a seguinte, com o fim de cada uma vindo do feed');
