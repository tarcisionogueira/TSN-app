// npm run testar:rotulo-dentro-do-link — o nome do documento que fica DENTRO do <a> vale mais que o bloco vizinho.
// 11/12 (Renovar, layout "lv-tile"): o PDF "Matrícula Imóvel" era gravado como edital porque o rótulo saía do
// bloco que juntava os ladrilhos ("Edital Regras Planilha"). Cliente via "lote sem matrícula" com o PDF na página.
import assert from 'node:assert/strict';
import { rotuloDoBloco, classificar } from '../../api/_doc-scan.js';
import { parseDetalhe } from '../../scripts/lib/leilaopro-parse.mjs';
import { tipoAnexoAstavero } from '../../scripts/lib/astavero-json.mjs';
let n = 0; const ok = (m) => { n++; console.log('  ✓', m); };
const tipo = (html, href) => classificar(rotuloDoBloco(html, href));

const tiles = `<div class="lv-docs">
 <a href="/leilao/x/regras" class="lv-tile doc-pdf"><i class="fas fa-file-pdf"></i><span>Regras</span></a>
 <a href="/leilao/x/planilha" class="lv-tile doc-pdf"><i class="fas fa-file-pdf"></i><span>Planilha</span></a>
 <a href="/uploads/media/documentos_bem/0001/79/mat.pdf" class="lv-tile doc-pdf"><i class="fas fa-file-pdf"></i><span>Matrícula Imóvel</span></a>
 <a href="/uploads/media/documentos_leilao/0001/79/ed.pdf" class="lv-tile doc-pdf"><i class="fas fa-file-pdf"></i><span>Edital</span></a>
</div>`;
assert.equal(tipo(tiles, '/uploads/media/documentos_bem/0001/79/mat.pdf'), 'matricula'); ok('ladrilho "Matrícula Imóvel" → matrícula');
assert.equal(tipo(tiles, '/uploads/media/documentos_leilao/0001/79/ed.pdf'), 'edital'); ok('ladrilho "Edital" → edital');

// O texto do link que NÃO nomeia documento ("Visualizar") continua pelo bloco, como antes.
const li = `<ul><li><span>Laudo de avaliação</span> <a href="/x/laudo.pdf">Visualizar</a></li>
<li><span>Matrícula 12.345</span> <a href="/x/m.pdf">Baixar</a></li></ul>`;
assert.equal(tipo(li, '/x/laudo.pdf'), 'laudo'); ok('"Visualizar" segue o rótulo do bloco (laudo)');
assert.equal(tipo(li, '/x/m.pdf'), 'matricula'); ok('"Baixar" segue o rótulo do bloco (matrícula)');

// Ponta a ponta no parser da plataforma: a matrícula vai para link_matricula.
if (typeof parseDetalhe === 'function') {
  const det = parseDetalhe(`<html><head><title>Casa em Barros Cassal/RS</title></head><body>${tiles}</body></html>`, 'https://renovarleiloes.com.br/leilao/x/lote_id/1');
  assert.ok(String(det.link_matricula || '').endsWith('/mat.pdf'), `link_matricula = ${det.link_matricula}`);
  ok('parser leilaopro: link_matricula preenchido');
}
// Astavero (Baldissera, 11/12): a API só dá o nome do arquivo; PDF da pasta do LOTE sem outro nome é a matrícula.
const B = 'https://x/o/anexos/baldissera/6aff01d4a5ccde17c1883f30/';
const ast = (arquivo, pasta, lote = 'L1') => tipoAnexoAstavero({ arquivo, url: `${B}${pasta}/${arquivo}` }, lote);
assert.equal(ast('1555519529345-1795179477000.pdf', 'L1'), 'matricula'); ok('Astavero: PDF do lote com nome do cartório → matrícula');
assert.equal(ast('1444410235213-1.pdf', '6aff025da5ccde17c18846d1', '6b009efb'), 'matricula'); ok('Astavero: lote reaproveitado de outro pregão → matrícula');
assert.equal(ast('edital_2027-1.pdf', '6aff01d4a5ccde17c1883f30'), 'edital'); ok('Astavero: edital na pasta do leilão');
assert.equal(ast('regulamento.pdf', '6aff01d4a5ccde17c1883f30'), 'outro'); ok('Astavero: arquivo da pasta do leilão não vira matrícula');
assert.equal(ast('laudo-1.pdf', 'L1'), 'outro'); ok('Astavero: laudo do lote segue "outro"');
console.log(`✓ rotulo-dentro-do-link: ${n} casos`);
