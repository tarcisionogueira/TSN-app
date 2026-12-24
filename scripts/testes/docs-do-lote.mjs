/** Documentos do lote (24/12): classificador único e a leitura completa em cada família. Rode: npm run testar:docs-do-lote */
import { tipoDoDocumento, montarDocumentos, docsDoHtml } from '../lib/docs-do-lote.mjs';
import { lerArquivos } from '../lib/externo-parse.mjs';
import leiloar, { lotesComVizinhos, detalheComDocumentos, veiculoComDocumentos } from '../lib/motor/fontes/leiloar.mjs';
import { parseDetalhe as oferta } from '../lib/suporte-oferta-parse.mjs';
import { parseDetalhe as brasil, montarRow as rowBrasil } from '../lib/leilaobrasil-parse.mjs';

let ok = 0, falhas = 0;
const eq = (nome, a, b) => { if (JSON.stringify(a) === JSON.stringify(b)) ok++; else { falhas++; console.log(`✗ ${nome}\n  veio     ${JSON.stringify(a)}\n  esperado ${JSON.stringify(b)}`); } };

for (const [n, t] of [['RGI', 'matricula'], ['MAT RP', 'matricula'], ['CERT.DE MATRÍCULA', 'matricula'], ['certidão inteiro teor', 'matricula'], ['CERTIDÃO DE ÔNUS', 'matricula'], ['Matrícula 127.872 (2)', 'matricula'],
  ['Edital', 'edital'], ['EDITAL PROJUDI', 'edital'], ['Edital de Alienação (Venda Direta) e Intimação', 'edital'], ['Intimação do edital', 'outro'], ['Edital publicado no jornal', 'outro'],
  ['LAUDO DE AVALIAÇÃO', 'laudo'], ['Auto de avaliação', 'laudo'], ['Homologação da avaliação', 'outro'], ['AUTO DE PENHORA', 'outro'], ['IPTU', 'outro'], ['Material do lote', 'outro']]) eq(`tipo de "${n}"`, tipoDoDocumento(n), t);

const D = (...nomes) => nomes.map((nome, i) => ({ nome, url: `https://x.com/a/${i}.pdf` }));
eq('lixo do site fica fora; nome de sistema vira "Documento do leilão"', montarDocumentos(D('Aviso de Cookies', 'Currículo', 'sl-bem-10-6b0d-6b0e.pdf')).anexos.map((a) => a.nome), ['Documento do leilão']);
eq('o mesmo arquivo com e sem www entra uma vez', montarDocumentos([{ nome: 'Edital', url: 'https://x.com/a.pdf' }, { nome: 'EDITAL', url: 'https://www.x.com/a.pdf' }]).anexos.length, 1);
const varias = D('Matrícula 127.872', 'Matrícula 127.871', 'Certidão de Matrícula Sala 210', 'Matrícula do imóvel', 'Edital');
eq('vários lotes: só a matrícula do número do lote', montarDocumentos(varias, { texto: 'Casa, matrícula nº 127.871', soUmLote: false }).anexos.map((a) => a.nome), ['Matrícula 127.871', 'Edital']);
eq('vários lotes: ou a da mesma unidade', montarDocumentos(varias, { texto: 'Sala nº 210, 2º pavimento', soUmLote: false }).link_matricula, 'https://x.com/a/2.pdf');
eq('data no nome não é número de matrícula', montarDocumentos(D('Matrícula atualizada 14-12-2026'), { texto: 'leilão em 2026', soUmLote: false }).link_matricula, null);
eq('um lote só: toda matrícula é dele', montarDocumentos(varias).anexos.length, 5);

// Suporte/oferta: o rótulo vem depois de um ícone grande.
const icone = `<svg>${'<path d="M0 0"/>'.repeat(60)}</svg>`, link = (n, r) => `<a href="https://s.com/bens/1/arquivos/sl-bem-1-${n}.pdf" target="_blank">${icone}<span>${r}</span></a>`;
eq('rótulo depois do ícone', docsDoHtml(link(1, 'RGI.pdf')).map((d) => d.nome), ['RGI.pdf']);
const pag = `<script>var lote = ${JSON.stringify({ id: 1, titulo: 'SALA EM NITERÓI - RJ', descricao: 'Sala', status: 1, valorInicial: 200000 })};\nvar leilao = ${JSON.stringify({ judicial: true })};</script>${link(1, 'Edital')}${link(2, 'RGI')}${link(3, 'IPTU')}`;
const o = oferta(pag, 'https://x.com/oferta/leilao/imoveis/sala/1/id-1/sala');
eq('oferta: edital, matrícula e IPTU', [o?.anexos.map((a) => a.tipo), !!o?.link_edital, !!o?.link_matricula], [['edital', 'matricula', 'outro'], true, true]);

const lb = brasil(`<script>var lote = ${JSON.stringify({ id: 9, valorAvaliacao: 100000, leilao: { judicial: true }, bem: { siteTitulo: 'CASA', cidade: 'Bauru', uf: 'SP' } })};</script>${link(4, 'MATRICULA')}${link(5, 'Laudo de Avaliação')}`, 'https://x.com/eventos/leilao/9/casa/lote');
const rb = rowBrasil('https://x.com/eventos/leilao/9/casa/lote', lb, { fonte: 'X', leiloeiro: 'X' });
eq('leilaobrasil: a linha gravada leva os documentos', [rb.anexos.map((a) => a.tipo), !!rb.link_matricula], [['matricula', 'laudo'], true]);

// Leiloar: tabela da página "Edital e Informações".
const tr = (n, d, f) => `<tr><td>${n}</td><td>${d}</td><td align="center"><a href="/externo/cabecalhos/../../arquivos/arquivos_leilao/${f}.pdf" target="_blank">Ver Arquivo</a></td></tr>`;
const tabela = `<table><tbody>${tr('EDITAL', '', 'e')}${tr('Certidão de Matrícula', 'Sala 210', 'm1')}${tr('Certidão de Matrícula', '<b>Sala 311</b>', 'm2')}${tr('LAUDO DE AVALIAÇÃO', '', 'l')}</tbody></table>`;
eq('tabela com atributo na célula e descrição', lerArquivos(tabela, 'https://x.com').map((a) => [a.nome, a.descricao || null, a.url]).slice(0, 2), [['EDITAL', null, 'https://x.com/arquivos/arquivos_leilao/e.pdf'], ['Certidão de Matrícula', 'Sala 210', 'https://x.com/arquivos/arquivos_leilao/m1.pdf']]);
eq('página do leilão conta os lotes', lotesComVizinhos('<a href="/externo/arquivos/3">Edital e Informações</a><a href="/externo/lote/7/sala-em-brasilia">x</a>', 'https://x.com').size, 1);
eq('veículo usa a mesma leitura de documentos', leiloar.veiculos.parseDetalhe, veiculoComDocumentos);
eq('ficha ilegível continua nula', await detalheComDocumentos('<html></html>', 'https://x.com/externo/lote/7/sala', { fetchFonte: async () => ({ html: tabela }) }), null);

console.log(`${falhas ? '✗' : '✓'} docs-do-lote: ${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
