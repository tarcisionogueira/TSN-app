// #410 (05/12): descarte temporário (sem valor) relê ANTES do leilão. Caso real: Freitas 8225 lote 5, "EM LOTEAMENTO"
// em 05/12, lances abrem 09/12, encerra 14/12 — com 10 dias fixos a releitura caía em 15/12 e o lote nunca entrava.
import assert from 'node:assert/strict';
import { diasReleituraTemporaria as d } from '../lib/motor/runner.mjs';
const agora = Date.parse('2026-12-05T13:17:00Z');
assert.equal(d('2026-12-14T18:00:00Z', agora), 4, 'Freitas 8225: relê em 09/12, antes do leilão de 14/12');
assert.equal(d(null, agora), 10, 'sem data: 10 dias');
assert.equal(d('lixo', agora), 10, 'data ilegível: 10 dias');
assert.equal(d('2027-03-01T00:00:00Z', agora), 10, 'leilão distante: teto 10');
assert.equal(d('2026-12-06T00:00:00Z', agora), 1, 'leilão amanhã: piso 1');
assert.equal(d('2026-11-30T00:00:00Z', agora), 1, 'data passada: piso 1');
console.log('✓ releitura de descarte temporário cai antes do leilão');
