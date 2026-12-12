// Matrícula publicada pelo leiloeiro com nome que não dizia "matrícula" (inspeção de 11/12). Cada caso abaixo é um
// nome/arquivo REAL achado no acervo; o espelho em SQL é public.anexo_parece_matricula.
import assert from 'node:assert/strict';
import { anexoEhMatricula, nomeEhMatricula } from '../../api/_matricula-nome.js';
import { classificar as classificarDoc } from '../../scripts/lib/doc-fatos.mjs';
import { classificar as classificarScan } from '../../api/_doc-scan.js';
import { classificarTipoPorTexto } from '../../api/_doc-tipo.js';
import { tipoAnexoAstavero } from '../../scripts/lib/astavero-json.mjs';
import { anexosDeHtml } from '../../scripts/lib/dom-parse-util.mjs';
import { tipoDoAnexo } from '../../src/lib/tipo-anexo.js';

const CF = 'https://d1.cloudfront.net/media/lote/';
const sim = [
  ['Documento', `${CF}1._Matr%C3%ADcula_8Z2y5Np.pdf?Expires=1796963000&Signature=x`],   // ALFA
  ['Documento', `${CF}1._Matr%C3%83cula_J2u2ik5.pdf`],                                    // ALFA, acento estragado
  ['Documento', 'https://x/anexos/nelci/1/2/matr_cula_1_806-1794836903000.pdf'],          // Astavero
  ['Certidão de Ônus_Lote 02_Apt.pdf', 'https://static.suporteleiloes.com/sl-bem-1.pdf'], // SUPORTE
  ['CERTIDÃO IMOBILIARIA', 'https://x/certidao-imobiliaria-6b12.pdf'],                    // RAFAELARIBEIRO
  ['LOTE 1 - RI n. 182.908 - LOJA e SOBRELOJA', 'https://x/001618_000000_01_003388.pdf'],   // BRITES
  ['2º RI n. 138.611 - SP', 'https://x/a.pdf'],
  ['lote 1 - certidao 638435 - 375072 - t 31960 702', 'https://x/876d.pdf'],               // SUPERBID (ARISP)
  ['certidao-452851-86977-1', 'https://x/4b0a.pdf'],
  ['Matrícula', 'https://x/a.pdf'],
  ['RGI Mat. 59962', 'https://x/a.pdf'],
];
for (const [nome, url] of sim) assert.equal(anexoEhMatricula(nome, url), true, `devia ser matrícula: ${nome} ${url}`);

const nao = [
  ['Documento', `${CF}3.1._Avalia%C3%A7%C3%A3o__Matr%C3%ADcula_n.pdf`],   // avaliação QUE CITA a matrícula
  ['Documento', `${CF}VENAL_Matr%C3%ADcula_1.pdf`],
  ['Documento', 'https://x/edital_leilao_12.pdf'],
  ['Edital do leilão', 'https://x/a.pdf'],
  ['Certidão Negativa de Débitos', 'https://x/a.pdf'],
  ['Certidão de distribuição 12345 - 678', 'https://x/a.pdf'],
  ['Laudo de avaliação', 'https://x/a.pdf'],
  ['Matriz de risco', 'https://x/a.pdf'],
  ['Documento', 'https://x/0a7a716e64f4e57df13144d3b058f3a8.pdf'],    // hash: só a regra da FONTE decide
];
for (const [nome, url] of nao) assert.equal(anexoEhMatricula(nome, url), false, `NÃO devia ser matrícula: ${nome} ${url}`);
assert.equal(nomeEhMatricula('Documentos do lote'), false);

// Os classificadores que gravam o tipo usam a mesma régua.
assert.equal(classificarDoc(`${CF}1._Matr%C3%ADcula_x.pdf`, 'Documento'), 'matricula', 'captura-documentos');
assert.equal(classificarDoc('https://x/a.pdf', 'Certidão de Ônus Lote 3'), 'matricula');
assert.equal(classificarScan('Certidão de Ônus_Lote 02.pdf https://x/sl-bem-1.pdf'), 'matricula', 'varredura da página');
assert.equal(classificarScan('RI n. 20.871 - Catanduva/SP'), 'matricula');
assert.equal(classificarScan('Certidão negativa de débitos'), 'anexo');
assert.equal(tipoAnexoAstavero({ arquivo: 'matr_cula-1787768811000.pdf', url: 'https://x/anexos/k/1/1/matr_cula.pdf' }, null), 'matricula');
assert.equal(tipoDoAnexo({ tipo: 'outro', nome: 'Certidão de Ônus_Lote 02.pdf' }), 'matricula', 'tela');
assert.equal(tipoDoAnexo({ tipo: 'outro', nome: 'lote 2 - certidao 638435 - 375068 - m 97321' }), 'matricula');
assert.equal(tipoDoAnexo({ tipo: 'outro', nome: 'Certidão negativa' }), 'outro');

// ALFA: a página tem o link com o nome CODIFICADO.
const html = `<a href="${CF}1._Matr%C3%ADcula_abc.pdf?Expires=1">Certidão de Matrícula</a>
  <a href="${CF}3.1._Avalia%C3%A7%C3%A3o__Matr%C3%ADcula.pdf">Avaliação</a><a href="${CF}Edital_x.pdf">Edital</a>`;
const d = anexosDeHtml(html, 'https://alfaleiloes.com/lote/1');
assert.equal(d.anexos.find(a => /1\._Matr/.test(a.url)).tipo, 'matricula');
assert.equal(d.anexos.find(a => /Avalia/.test(a.url)).tipo, 'outro');
assert.equal(d.anexos.find(a => /Edital/.test(a.url)).tipo, 'edital');
assert.match(d.link_matricula, /1\._Matr/);

// Conteúdo: a e-certidão do ONR traz só a marca d'água como texto (o resto é imagem).
assert.equal(classificarTipoPorTexto('SOLICITADO POR: FULANA DE TAL - CPF/CNPJ: ***.099.033-** DATA: 03/07/2026 09:40:55 SOLICITADO POR: FULANA DE TAL - CPF/CNPJ: ***.099.033-** DATA: 03/07/2026 09:40:55'), 'matricula');
assert.equal(classificarTipoPorTexto('EDITAL DE LEILÃO PÚBLICO o leiloeiro oficial torna público ... SOLICITADO POR: X - CPF/CNPJ: 1'), 'edital', 'edital continua edital');

console.log('matricula-pelo-nome-e-arquivo: ok');
