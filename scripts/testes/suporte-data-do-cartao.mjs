// Suporte Leilões — data do cartão da listagem (24/12, TriLeilões: a página do lote quase nunca traz a praça).
import assert from 'node:assert/strict';
import { dataDoCartaoSuporte, dataDoLeilaoSuporte, dataPorLeilaoSuporte } from '../lib/suporte-cartao.mjs';
const H = '2026-12-24';
assert.equal(dataDoCartaoSuporte('Lote 1 Aberto para Lances Casas Torres - RS Leilão 21/01/2027 R$ 710.000,00', H), '2027-01-21');
assert.equal(dataDoCartaoSuporte('Casas Torres - RS Leilão 21/11/2026 R$ 710.000,00', H), null, 'data vencida não entra');
assert.equal(dataDoCartaoSuporte('Casas Torres - RS R$ 710.000,00', H), null);
assert.equal(dataDoCartaoSuporte(undefined, H), null);

// Data do VEÍCULO: vem do bloco `var lote` da página
const D = (d, tz = 'America\\/Sao_Paulo') => `{"date":"${d}.000000","timezone_type":3,"timezone":"${tz}"}`;
const pag = (l, pre = '') => `<script>${pre} var lote = {"id":5,"dataFechamento":${D('2026-12-23 16:24:11')},"sucata":false,"leilao":{"id":9,${l}}};</script>`;
assert.equal(dataDoLeilaoSuporte(pag(`"praca":1,"data1":${D('2027-01-22 19:00:00')},"data2":null,"dataProximoLeilao":${D('2027-01-22 19:00:00')}`)), '2027-01-22T19:00:00-03:00');
assert.equal(dataDoLeilaoSuporte(pag(`"praca":2,"data1":${D('2027-01-10 10:00:00')},"data2":${D('2027-01-20 10:00:00')},"dataProximoLeilao":null`)), '2027-01-20T10:00:00-03:00', '2ª praça corrente');
assert.equal(dataDoLeilaoSuporte(pag(`"praca":1,"data1":${D('2027-01-10 10:00:00', 'America\\/Cuiaba')}`)), '2027-01-10T10:00:00-04:00');
assert.equal(dataDoLeilaoSuporte(pag('"praca":1,"data1":null,"data2":null,"dataProximoLeilao":null')), null, 'leilão sem data marcada; o fechamento do lote não serve');
assert.equal(dataDoLeilaoSuporte('<p>sem bloco</p>'), null);
const h = (n, i) => `https://x.com.br/eventos/leilao/${n}/lote/${i}/y`;
const m = dataPorLeilaoSuporte([{ href: h('a', 1), data: 'D1' }, { href: h('a', 2), data: 'D1' }, { href: h('b', 3), data: 'D1' }, { href: h('b', 4), data: 'D2' }, { href: h('c', 5), data: 'D1' }, { href: h('c', 6), data: null }]);
assert.deepEqual([...m], [['a', 'D1']], 'nome repetido com datas diferentes não é herdado');
console.log('suporte-data-do-cartao: ok');
