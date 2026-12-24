// 24/12: três sites publicavam edital e matrícula e o lote ficava "sem documento". Fixtures sintéticas.
import assert from 'node:assert/strict';
import { documentosDaRocha } from '../lib/rocha-parse.mjs';
import { detalheComDocumentos } from '../lib/motor/fontes/rocha.mjs';
import { documentosDaCR, paginasDeArquivos } from '../lib/crleiloes-docs.mjs';
import { parseDetalhe } from '../lib/leilaopro-parse.mjs';

// ROCHA: o nome e o edital só existem nos dados do componente da página crua.
const attr = (o) => JSON.stringify(o).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const doc = (nome, file, path = 'rochaleiloes2/documentos/leilao/9') => ({ nome, file, path, edital: 0 });
const pagina = (n, leilao, lote) => `<detalhes-lote :count_lotes="${n}" :leilao="${attr(leilao)}" :lote="${attr(lote)}"/>`;
const um = documentosDaRocha(pagina(1, { documentos: [doc('Matricula', 'm.pdf')], edital: { ...doc('EDITAL_FULANO', 'e.pdf'), edital: 1 } }, { documentos: [] }));
assert.equal(um.link_edital, 'https://portalrocha-files-n-virginia-bucket.s3.us-east-1.amazonaws.com/rochaleiloes2/documentos/leilao/9/e.pdf');
assert.match(um.link_matricula, /\/m\.pdf$/);
const velho = documentosDaRocha(pagina(1, { documentos: [], edital: null }, { documentos: [doc('AVALIAÇÃO', 'a.pdf', 'rochaleiloes/documentos/leilao/5'), doc('MATRÍCULA', 'mm.pdf', 'rochaleiloes/documentos/leilao/5')] }));
assert.match(velho.link_matricula, /portalrocha-old-files.*\/mm\.pdf$/);
assert.equal(velho.anexos.find((a) => /a\.pdf$/.test(a.url)).tipo, 'laudo');
// Leilão com vários lotes: matrícula do leilão sem número que bata não é deste imóvel.
const varios = documentosDaRocha(pagina(3, { documentos: [doc('Matricula 11.111', 'x.pdf')], edital: null }, { lote_descricao: 'Matrícula 22.222', documentos: [] }));
assert.equal(varios, null);
assert.equal(documentosDaRocha('<div>sem dados</div>'), null);
// Página crua recusada: fica com o que a tela mostrou, sem quebrar a leitura.
const tela = '<p>Lance inicial: R$ 100.000,00</p><a href="https://x.com/doc1.pdf">ver</a>';
const recusado = await detalheComDocumentos(tela, 'https://rochaleiloes.com.br/lote/1', { fetchImpl: async () => ({ ok: false, status: 403 }) });
assert.equal(recusado.anexos.length, 1);

// CR LEILÕES
const ficha = '<a href="/bens/arquivos/7/1">Ver arquivos do lote 1</a><a href="/cabecalho/arquivos/5">Edital</a><a href="/cabecalho/arquivos/5">Edital</a>';
assert.deepEqual(paginasDeArquivos(ficha, 'https://cr.test'), ['https://cr.test/bens/arquivos/7/1', 'https://cr.test/cabecalho/arquivos/5']);
const listas = ['<li><a href="https://a.test/58/arquivos/arquivos_bem/aa.pdf" class="link"><i></i> CERTIDÃO ATUALIZADA</a></li>',
  '<td><a href="https://a.test/58/arquivos/arquivos_leilao/2026-bb.pdf" target="_blank"><i></i> Ver Arquivo</a></td>'];
const cr = documentosDaCR(listas);
assert.match(cr.link_edital, /bb\.pdf$/); assert.match(cr.link_matricula, /aa\.pdf$/);
assert.equal(documentosDaCR(listas, { imovel: false }).link_matricula, null); // veículo não tem matrícula

// LEILÃOPRO: o título do item prova o edital quando o endereço não diz.
const item = (t, sub, href) => `<div class="documento-item"><h5 class="documento-titulo">${t}</h5><p class="documento-descricao">${sub}</p><div class="documento-acoes"><a href="${href}" class="btn">Download</a></div></div>`;
const SUB = 'Documento oficial com todas as regras e condições do leilão';
const lp = parseDetalhe(`<h1>Casa</h1>${item('Edital de Leilão', SUB, '/media/download/41')}`, 'https://lp.test/leilao/x/lote_id/1');
assert.equal(lp.link_edital, 'https://lp.test/media/download/41');
const word = parseDetalhe(`<h1>Casa</h1>${item('Edital de Leilão', SUB, '/media/download/41').replace('</a></div>', '</a><a href="/uploads/media/documentos_leilao/0001/ab.doc">Visualizar</a></div>')}`, 'https://lp.test/leilao/x/lote_id/1');
assert.equal(word.link_edital, 'https://lp.test/uploads/media/documentos_leilao/0001/ab.doc'); assert.equal(word.anexos.length, 1);
const outro = parseDetalhe(`<h1>Casa</h1>${item('Regras de venda', SUB, '/media/download/42')}`, 'https://lp.test/leilao/x/lote_id/1');
assert.equal(outro.link_edital, null);
console.log('OK documentos-rocha-cr-leilaopro');
