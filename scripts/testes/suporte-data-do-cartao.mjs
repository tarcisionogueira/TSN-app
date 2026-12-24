// Suporte Leilões — data do cartão da listagem (24/12, TriLeilões: a página do lote quase nunca traz a praça).
import assert from 'node:assert/strict';
import { dataDoCartaoSuporte } from '../lib/suporte-cartao.mjs';
const H = '2026-12-24';
assert.equal(dataDoCartaoSuporte('Lote 1 Aberto para Lances Casas Torres - RS Leilão 21/01/2027 R$ 710.000,00', H), '2027-01-21');
assert.equal(dataDoCartaoSuporte('Casas Torres - RS Leilão 21/11/2026 R$ 710.000,00', H), null, 'data vencida não entra');
assert.equal(dataDoCartaoSuporte('Casas Torres - RS R$ 710.000,00', H), null);
assert.equal(dataDoCartaoSuporte(undefined, H), null);
console.log('suporte-data-do-cartao: ok');
