/** MJ Leilões (24/12): card com <h3 style>, "Encerramento:" e documentos só na página do lote. Fixture sintética. */
import assert from 'node:assert/strict';
import { TENANTS, detalhesDoCatalogo, documentosDaPagina, montarRow } from '../lib/suporte-classico-parse.mjs';

const card = (pracas) => `<div id="lote77" class="lote"><a href="/lote/77/terreno-em-salto-sp" class="lote-image"><div class="lote-numero">1</div></a>
<h3 style="overflow: hidden">Lote de terreno urbano medindo 18.000,00m² em Salto SP</h3>
<p class="descricao"><p>Terreno sem benfeitorias. Matrícula nº 71.083.</p><h3>Falso título</h3>
<div class="text-black-50"><small>Localização: Salto
 / SP</small></div><div class="info-more"><div class="right-infos">${pracas}</div></div>
<div class="lote-stats"><div class="stats valorAtual"><span>R$ 3.220.000,00</span><p>Lance inicial</p></div></div></div>`;
const ler = (p, dia) => {
  const agora = Date.now; Date.now = () => +new Date(dia);
  try { return [...detalhesDoCatalogo(card(p), TENANTS.mj.base).values()][0]; } finally { Date.now = agora; }
};
const ano = new Date().getFullYear() + 1;
const mj = ler(`<p><strong>Primeira praça:</strong> 22/12/${ano - 2} 10:00</p><p><strong>Encerramento:</strong> 26/01/${ano} 10:00</p>`, `${ano - 1}-12-24`);
assert.equal(mj.titulo, 'Lote de terreno urbano medindo 18.000,00m² em Salto SP', 'o título é o primeiro h3, mesmo com style');
assert.equal(mj.encerrado, false, 'abertura passada com encerramento futuro segue aberto');
assert.equal(mj.data_leilao, `${ano}-01-26`);
assert.equal(mj.data_leilao_2, null);
assert.equal(mj.valor_minimo, 3220000);
assert.equal(mj.cidade, 'Salto');
const fechado = ler(`<p><strong>Primeira praça:</strong> 10/12/2024 10:00</p><p><strong>Encerramento:</strong> 22/12/2024 10:00</p>`);
assert.equal(fechado.encerrado, true);
// Os outros sites do modelo (Mariano): duas praças, sem "Encerramento" — comportamento de antes.
const duas = ler(`<p><strong>Primeira praça:</strong> 14/01/${ano} 11:00</p><p><strong>Segunda praça:</strong> 20/01/${ano} 11:30</p>`);
assert.equal(duas.data_leilao, `${ano}-01-14`);
assert.ok(duas.data_leilao_2.startsWith(`${ano}-01-20`));

const pg = `<a data-index="4" href="https://s/x/foto.pdf"> <img src="https://s/x/foto.pdf" alt="FOTO GOOGLE.pdf"> </a>
<a class="btn" href="https://s/leiloes/64/documentos/sl-doc-64.pdf"><i></i> <!--Visualizar--> Edital</a>
<li><a href="https://s/x/m.pdf" target="_blank"><div><svg></svg></div> <span>MATRÍCULA 71.083.pdf</span></a></li>`;
const d = documentosDaPagina(pg, 'Matrícula nº 71.083');
assert.deepEqual(d.anexos.map((a) => a.tipo), ['edital', 'matricula'], 'o PDF da galeria de fotos fica de fora');
assert.equal(d.link_edital, 'https://s/leiloes/64/documentos/sl-doc-64.pdf');
assert.equal(montarRow('https://u/lote/77', { ...mj, ...d }, TENANTS.mj).link_edital, d.link_edital);
console.log('suporte-classico-mj: ok');
