// Lance Certo Leilões — contra HTML/JSON REAL baixado em 07/12. Fixtures: scripts/testes/fixtures/lancecerto-*
// (catálogo JSON pág. 1; lote da Caixa com o <select> dos 579 lotes; lote e leilão do TJRN; lote de veículo da PRF).
import fs from 'fs';
import { TENANTS, extrairUrlsDeEvento, extrairUrlsDeLote, idDaUrl, leilaoDeImovel, dataHora, parseDetalhe, montarRow, checarQualidade } from '../lib/lancecerto-parse.mjs';

const F = (n) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
const AGORA = new Date('2026-12-07T11:30:00-03:00');
const T = TENANTS.lancecerto;
let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const passou = JSON.stringify(a) === JSON.stringify(b); passou ? ok++ : falhas++; if (!passou) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

// ── Catálogo: só leilão de imóvel (a pág. 1 de 07/12 tem 16 leilões; 14 são veículo/sucata) ──
const ev = extrairUrlsDeEvento(F('lancecerto-catalogo.json'), T.base);
eq('catálogo: só os 2 do TJRN', [...ev.keys()], ['091226TJRN', '161226TJRN']);
eq('catálogo: url do leilão', ev.get('091226TJRN'), 'https://www.lancecertoleiloes.com.br/leilao/091226TJRN');
eq('catálogo: HTML não é catálogo', extrairUrlsDeEvento('<html></html>').size, 0);
eq('filtro: Caixa entra', leilaoDeImovel({ Edital: '060127CX', Descricao: '' }), true);
eq('filtro: sufixo de veículo sai', ['041226RE', '101226PRFSU', '151226PART', '171226PCFER', '181226NFVEIC'].map((e) => leilaoDeImovel({ Edital: e, Descricao: '' })), [false, false, false, false, false]);
eq('filtro: texto de veículo sai', leilaoDeImovel({ Edital: '161226VX', Descricao: '<strong>LEIL&Atilde;O DE MOTOS</strong>' }), false);
eq('filtro: lote de teste da plataforma sai', leilaoDeImovel({ Edital: 'TESTEVIP', Descricao: '' }), false);

// ── Lotes: o <select> da página do lote traz o leilão inteiro ──
const lt = extrairUrlsDeLote(F('lancecerto-lote-caixa.html'), T.base);
eq('select: 579 lotes do 060127CX', lt.size, 579);
eq('select: url do lote', lt.get('956877'), 'https://www.lancecertoleiloes.com.br/leilao/060127CX/lote/956877');
eq('leilão TJRN: card do lote, sem o TESTEVIP', [...extrairUrlsDeLote(F('lancecerto-leilao-tjrn.html'), T.base).keys()], ['962948']);
eq('id da url', idDaUrl('https://www.lancecertoleiloes.com.br/leilao/060127CX/lote/956876'), '956876');
eq('data "06/01/2027  10h00"', dataHora('06/01/2027  10h00'), '2027-01-06T10:00:00-03:00');

// ── Lote da Caixa ──
const uc = 'https://www.lancecertoleiloes.com.br/leilao/060127CX/lote/956876';
const dc = parseDetalhe(F('lancecerto-lote-caixa.html'), uc, { agora: AGORA });
const rc = montarRow(uc, dc, T);
eq('caixa: fonte_id', rc.fonte_id, 'lancecerto_956876');
eq('caixa: título', rc.titulo, 'Casa - Planalto - Arapiraca/AL');
eq('caixa: cidade/UF (lblCidade "ARAPIRACA (Interior)", lblEstado "ALAGOAS")', [rc.cidade, rc.estado], ['Arapiraca', 'AL']);
eq('caixa: valores (sem avaliação na página)', [rc.valor_minimo, rc.valor_avaliacao], [175000, 0]);
eq('caixa: extrajudicial', rc.modalidade, 'extrajudicial');
eq('caixa: área e matrícula', [rc.area_m2, rc.numero_matricula], [56.24, '46075']);
eq('caixa: data', rc.data_leilao, '2027-01-06T10:00:00-03:00');
eq('caixa: edital e matrícula', [!!rc.link_edital, /\.pdf$/.test(rc.link_matricula)], [true, true]);
eq('caixa: foto', /galeria\/padrao\/.+\.jpg$/.test(rc.link_foto), true);
eq('caixa: comitente por extenso', /Comitente: Caixa Econômica Federal/.test(rc.descricao), true);
eq('caixa: aberto', [dc.encerrado, dc.naoImovel], [false, false]);
eq('caixa: passa na qualidade', checarQualidade(rc).ok, true);
eq('caixa: praça passada encerra', parseDetalhe(F('lancecerto-lote-caixa.html'), uc, { agora: new Date('2027-01-07T00:00:00-03:00') }).encerrado, true);

// ── Lote judicial do TJRN: avaliação, processo e ocupação ──
const uj = 'https://www.lancecertoleiloes.com.br/leilao/091226TJRN/lote/962948';
const rj = montarRow(uj, parseDetalhe(F('lancecerto-lote-tjrn.html'), uj, { agora: AGORA }), T);
eq('tjrn: judicial', rj.modalidade, 'judicial');
eq('tjrn: cidade "NATAL (Capital)"', [rj.cidade, rj.estado], ['Natal', 'RN']);
eq('tjrn: avaliação e lance', [rj.valor_avaliacao, rj.valor_minimo], [350000, 175000]);
eq('tjrn: processo e ocupação na descrição', [/Processo nº 0131299-51\.2012\.8\.20\.0001/.test(rj.descricao), /Situação: Ocupado/.test(rj.descricao)], [true, true]);
eq('tjrn: 2 fotos', rj.fotos?.length, 2);

// ── Lote de veículo (categoria-mãe "OUTROS") ──
const uv = 'https://www.lancecertoleiloes.com.br/leilao/091226VE/lote/962952';
eq('veículo: naoImovel', parseDetalhe(F('lancecerto-lote-veiculo.html'), uv, { agora: AGORA }).naoImovel, true);
// Lote suspenso: a página some com lance, cidade e descrição, e fica o status.
const suspenso = F('lancecerto-lote-caixa.html').replace(/<span id="ContentPlaceHolder1_lblLanceinicial">[^<]*<\/span>/, '')
  .replace('id="ContentPlaceHolder1_lblStatus">Aberto', 'id="ContentPlaceHolder1_lblStatus">Suspenso');
eq('suspenso: encerrado, não ilegível', parseDetalhe(suspenso, uc, { agora: AGORA })?.encerrado, true);
eq('página que não é lote → null', parseDetalhe('<html>erro</html>', uv), null);

console.log(`${ok} ok · ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
