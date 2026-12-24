// SEU IMÓVEL BB (24/12) — páginas reais: 12145 (operadora escritoriodeleiloes, novo), 14401 (operadora Lance no Leilão,
// já coletado como gestao_29598), 14410 (anúncio de teste) e 11233 (cidade em caixa alta no card).
import fs from 'fs';
import { TENANTS, extrairUrlsDeLote, totalDoCatalogo, lerCard, urlDoParceiro, parseDetalhe, montarRow, checarQualidade, definirAtivosGestao } from '../lib/seuimovelbb-parse.mjs';
const ler = (n) => fs.readFileSync(new URL(`./fixtures/seuimovelbb-${n}`, import.meta.url), 'utf8');
let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const p = JSON.stringify(a) === JSON.stringify(b); p ? ok++ : falhas++; if (!p) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

const cat = ler('catalogo.json');
const urls = extrairUrlsDeLote(cat);
eq('catálogo: 4 cards, total declarado', [urls.size, totalDoCatalogo(cat)], [4, 225]);
const cards = JSON.parse(cat).cards.map(lerCard);
eq('card: rótulo d-none não conta (só venda direta)', cards.map((c) => [c.vendaDireta, c.leilao]), cards.map(() => [true, false]));
eq('card: cidade em caixa alta normalizada', cards.find((c) => c.id === '11233').cidade, 'Cidade Ocidental');

const operadora = ler('operadora.html');
const u = urls.get('12145');
const det = await parseDetalhe(ler('lote-operadora.html'), u, { fetchFonte: async () => ({ html: operadora }) });
const row = montarRow(u, det, TENANTS.seuimovelbb);
eq('12145 básico', [row.fonte_id, row.titulo, row.tipo, row.modalidade, row.valor_minimo, row.data_leilao], ['seuimovelbb_12145', 'Casa - São Gonçalo do Amarante/RN', 'casa', 'venda_direta', 61000, null]);
eq('12145 matrícula, área, endereço', [row.numero_matricula, row.area_m2, /Rua Boa Saude 490/.test(row.endereco)], ['39184', 52.46, true]);
eq('12145 PDFs da operadora', [/anexo-lote\/leilao\/11\/anexos\/15149\/ID100260%20-%20Matr%C3%ADcula\.pdf$/.test(row.link_matricula), /leilao-anexo\/id\/11\/documento\/295$/.test(row.link_edital)], [true, true]);
eq('12145 passa', checarQualidade(row, { estrito: false }).descartar, false);
const semOp = await parseDetalhe(ler('lote-operadora.html'), u, { fetchFonte: async () => ({ html: null, via: 'HTTP 500' }) });
eq('operadora fora do ar: lote entra sem matrícula, com link da operadora', [semOp.link_matricula, semOp.link_edital], [null, urlDoParceiro(ler('lote-operadora.html'))]);

const ul = urls.get('14401');
const rl = montarRow(ul, await parseDetalhe(ler('lote-lance.html'), ul, {}), TENANTS.seuimovelbb);
eq('o id da operadora não vai para o banco', Object.keys(rl).includes('_idLoteLance'), false);
definirAtivosGestao(['gestao_29598']);
eq('já coletado pela GESTAOLEILOES: fora', checarQualidade(rl, { estrito: false }).faltando, ['ja_coletado']);
definirAtivosGestao([]);
eq('a GESTAOLEILOES não tem: entra', checarQualidade(rl, { estrito: false }).descartar, false);
definirAtivosGestao(null);
eq('não li a GESTAOLEILOES: não duplica', checarQualidade(rl, { estrito: false }).faltando, ['ja_coletado']);
eq('página que não é de imóvel = não li', await parseDetalhe('<html>erro</html>', ul, {}), null);
eq('catálogo ilegível = vazio', extrairUrlsDeLote('<html>').size, 0);

console.log(falhas ? `\n${falhas} falha(s), ${ok} ok` : `✓ seuimovelbb-parse: ${ok}/${ok} asserções`);
if (falhas) process.exit(1);
