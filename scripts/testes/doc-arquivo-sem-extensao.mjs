// 23/12: matrícula publicada em endereço SEM extensão (WebLeilões, Resale/CALIL) deixava o selo apagado, e a tela e o
// servidor discordavam. Espelho em SQL: public.doc_arquivo (20261223e_doc_arquivo_webleiloes_resale.sql).
import assert from 'node:assert/strict';
import { ehDocArquivo, ehMatriculaValida } from '../../src/utils/documento.js';
const sim = [
  'https://www.webleiloes.com.br/api/core/publico/documentos/1042',
  'https://cdn.resale.com.br/94c99e2c-25c1-4045-84e8-85279770ba0b',
  'https://x/a.pdf?v=1',
];
const nao = [
  'https://www.barretoleiloes.com.br/downloadlote/135/403/',   // link quebrado na origem (404)
  'https://www.danielgarcialeiloes.com.br/matriculas',          // página
  'https://hastapublica.com.br/lote/103512/casa-matr-50-762',   // página de lote
  'https://www.webleiloes.com.br/lote/apartamento-642/',
  'https://cdn.resale.com.br/',
];
for (const u of sim) { assert.equal(ehDocArquivo(u), true, u); assert.equal(ehMatriculaValida(u), true, u); }
for (const u of nao) assert.equal(ehMatriculaValida(u), false, u);
console.log('doc-arquivo-sem-extensao: ok');
