// "Terreno" da Caixa com casa em cima (24/12): o tipo sai do anúncio e da matrícula, e matrícula de outro lote não conta.
import assert from 'node:assert/strict';
import { areasCaixa, edificacaoNoAnuncio, edificacaoNaMatricula } from '../../api/_tipo-edificado.js';

const cx = (total, terreno, resto = '') => `Venda Online — Terreno, ${total} de área total, 0.00 de área privativa, ${terreno} de área do terreno${resto}.`;
const comodos = ',  1 qto(s), a.serv, WC, 1 sala(s), cozinha';

assert.deepEqual(areasCaixa(cx('27.15', '111.84')), { total: 27.15, privativa: 0, terreno: 111.84 });
assert.equal(areasCaixa('Lote de 250 m² no Centro'), null);

// O caso do dono: a casa tem 27,15 m² e o terreno 111,84 m².
const feira = edificacaoNoAnuncio(cx('27.15', '111.84', comodos));
assert.equal(feira.construida, 27.15); assert.equal(feira.terreno, 111.84);
assert.equal(edificacaoNoAnuncio(cx('47.55', '171.12')).construida, 47.55); // só as duas áreas
assert.equal(edificacaoNoAnuncio(cx('282.19', '182.00')).construida, 282.19); // dois pavimentos
assert.equal(edificacaoNoAnuncio(cx('0.00', '202.76', comodos)).construida, 0); // há casa, sem área declarada: não inventa

// Continuam terreno.
assert.equal(edificacaoNoAnuncio(cx('1000.00', '1000.00')), null);
assert.equal(edificacaoNoAnuncio(cx('0.00', '300.00')), null);
assert.equal(edificacaoNoAnuncio(cx('1.00', '225.00')), null);
assert.equal(edificacaoNoAnuncio(cx('305.63', '864.00')), null); // pasto
assert.equal(edificacaoNoAnuncio(cx('642.50', '12279.94')), null); // laticínio
assert.equal(edificacaoNoAnuncio(null), null);

const mat = (areaPrivativaM2, areaTerrenoM2, numeroMatricula) => ({ areaPrivativaM2, areaTerrenoM2, numeroMatricula });
assert.equal(edificacaoNaMatricula({ matricula: mat(60, null, '1.234'), numeroDoLote: '01234', terrenoAnuncio: 200 }).terreno, 200);
assert.equal(edificacaoNaMatricula({ matricula: mat(60, 205, null), terrenoAnuncio: 200 }).construida, 60);
assert.equal(edificacaoNaMatricula({ matricula: mat(814.41, 4121, '161848'), terrenoAnuncio: 280 }), null); // matrícula de outro lote
assert.equal(edificacaoNaMatricula({ matricula: mat(60, 205, '999'), numeroDoLote: '1234', terrenoAnuncio: 200 }), null);
assert.equal(edificacaoNaMatricula({ matricula: mat(2240, 2240, '1'), numeroDoLote: '1', terrenoAnuncio: 2240 }), null); // lote lido como privativa
assert.equal(edificacaoNaMatricula({ matricula: mat(200.45, null, '1'), numeroDoLote: '1', terrenoAnuncio: 200.45 }), null);
assert.equal(edificacaoNaMatricula({ matricula: mat(60, 205, '1'), numeroDoLote: '1', terrenoAnuncio: 200, descricao: 'Terreno sem benfeitorias.' }), null);
assert.equal(edificacaoNaMatricula({ matricula: null }), null);
console.log('ok terreno-com-casa');
