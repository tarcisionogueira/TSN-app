// #501 (01/12): impressão digital do catálogo — o esqueleto ignora o que muda sozinho e os links contam só o caminho de lote.
import assert from 'node:assert/strict';
import { impressaoDoHtml as f } from '../../api/catalogo-impressao-cron.js';

const card = (i, extra = '') => `<div class="card lote-card ${extra}"><a class="link-lote" href="/lote/casa-${i}/${100 + i}/">Casa</a><span class="preco">R$</span></div>`;
const pagina = (n, extra) => `<html><body class="home">${Array.from({ length: n }, (_, i) => card(i, extra)).join('')}<a href="/contato">c</a><a href="https://outro.com.br/lote/1/">x</a></body></html>`;

const a = f(pagina(6), 'www.exemplo.com.br', 'lote');
assert.equal(a.links, 6);                                   // só /lote/ do próprio host, sem repetir
assert.deepEqual(a.esqueleto, ['card', 'link-lote', 'lote-card', 'preco']);   // "home" aparece 1× → fora
// Hash de CSS-in-JS e classe com número mudam a cada build: não podem mexer na impressão.
assert.equal(f(pagina(6, 'css-1a2b3c sc-XyZ jsx-123 _3fGh col-6'), 'www.exemplo.com.br', 'lote').hash, a.hash);
// Mesmo layout com outra quantidade de lotes: mesmo esqueleto (o catálogo esvaziar não é troca de layout).
assert.equal(f(pagina(3), 'exemplo.com.br', 'lote').hash, a.hash);
// Layout novo: esqueleto diferente e os links no caminho antigo somem.
const novo = f(`<html>${Array.from({ length: 6 }, (_, i) => `<article class="item-leilao"><a class="ver" href="/imovel/${i}">v</a><b class="valor">R$</b></article>`).join('')}</html>`, 'exemplo.com.br', 'lote');
assert.equal(novo.links, 0);
assert.notEqual(novo.hash, a.hash);
// href malformado não derruba a medição.
assert.equal(f('<a href="http://[::1">x</a>', 'exemplo.com.br', 'lote').links, 0);
console.log('ok — impressão do catálogo: esqueleto estável, links de lote só do próprio host, layout novo detectado');
