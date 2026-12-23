// MERCADO BOM VALOR (mercado.bomvalor.com.br, 17/12) — fixtures SINTÉTICAS no formato do site (o JSON `sharedData.lote`
// e o card da lista, como vistos em 17/12), com dados inventados: as páginas reais de lote judicial trazem nome de
// executado e de juiz, e o repositório é público.
//   lista (JSON da API de busca, 23/12): 4 itens — 1 espelho do Comprei (imoveis-in-out + "Compra por Proposta"), 1 imoveis-in-out de outro selo,
//          1 judicial, 1 Resale;
//   judicial: duas praças, edital + matrícula, processo; resale: praça única, área em hectares, cidade do JSON que não
//   existe (vale a do título), avaliação do EVENTO com 2 lotes (não é deste); comprei: espelho; encerrado: "Não Vendido", DF.
import fs from 'fs';
import { enumerar } from '../lib/motor/runner.mjs';
import { TENANTS, BASE, extrairUrlsDeLote, proximaPagina, totalDoCatalogo, urlCandidata, definirIdsJaColetados, ehEspelhoComprei, idDaUrl, parseDetalhe, montarRow, checarQualidade, tipoDaCategoria } from '../lib/mercadobomvalor-parse.mjs';

const ler = (n) => fs.readFileSync(new URL(`./fixtures/mercadobomvalor-${n}.html`, import.meta.url), 'utf8');
const HOJE = new Date('2026-12-17T12:00:00-03:00');
const T = TENANTS.mercadobomvalor;
let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const passou = JSON.stringify(a) === JSON.stringify(b); passou ? ok++ : falhas++; if (!passou) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

// Lista
const LISTA = fs.readFileSync(new URL('./fixtures/mercadobomvalor-lista.json', import.meta.url), 'utf8');
const lista = extrairUrlsDeLote(LISTA);
eq('lista: 4 cards, id MBV → url absoluta', [lista.size, lista.get('700001')], [4, `${BASE}/imoveis/terreno/terreno-a-t-250-m-jd-exemplo-itanhaem-sp-700001`]);
eq('lista: slug como o site escreve (número com ponto e vírgula, ² fora)', lista.get('700005'), `${BASE}/imoveis/casa/casa-a-t-77-137-50-m-centro-exemplo-sp-700005`);
const velho = (id, ends_at) => ({ lot_id: id, title: 'Apto', category: 'Apartamento', ends_at });
const vis = extrairUrlsDeLote(JSON.stringify({ items: [velho(900001, '2026-11-23T19:01:00+00:00'), velho(900002, '2026-12-15T19:01:00+00:00')] }), BASE, HOJE.getTime());
eq('lista: vencido há mais de uma semana não é lido; o recente é', [...vis.values()].filter(urlCandidata).map(idDaUrl), ['900002']);
eq('lista: próxima página pelo cursor, total declarado', [proximaPagina(LISTA, 'https://x/l?a=1'), totalDoCatalogo(LISTA)], ['https://x/l?a=1&cursor=abc%2B%2F%3D', 450]);
eq('lista: última página não tem próxima; HTML no lugar do JSON não vira lote', [proximaPagina('{"items":[],"page_info":{"next_cursor":null}}', 'x'), extrairUrlsDeLote('<html></html>').size, totalDoCatalogo('<html></html>')], [null, 0, null]);
// Motor: segue o cursor até acabar; página do meio que não abre = lista cortada (a varredura de sumidos não roda).
const pag = (ids, prox) => JSON.stringify({ items: ids.map((lot_id) => ({ lot_id, title: 'Casa', category: 'Casa' })), page_info: { next_cursor: prox }, meta: { total: 3 } });
const cfgT = { parse: { extrairUrlsDeLote, proximaPagina, totalDoCatalogo } };
const TT = { fonte: 'TESTE', base: 'https://x', catalogo: '/l?a=1' };
const abrir = (paginas) => async (u) => ({ html: paginas[u] ?? null, via: 'teste' });
const p1 = pag([800001, 800002], 'c2');
const cheia = await enumerar(abrir({ 'https://x/l?a=1': p1, 'https://x/l?a=1&cursor=c2': pag([800003], null) }), TT, cfgT, { maxPages: 12 });
const meio = await enumerar(abrir({ 'https://x/l?a=1': p1 }), TT, cfgT, { maxPages: 12 });
eq('motor: cursor lê as 2 páginas; a que falha corta a lista', [cheia.urls.length, !!cheia.cortada, meio.urls.length, /página 2/.test(meio.cortada || '')], [3, false, 2, true]);
eq('espelho do Comprei anotado só pelo selo + rede', ['700003', '700005', '700001'].map(ehEspelhoComprei), [true, false, false]);
definirIdsJaColetados(['700002']);
eq('urlCandidata: fora o espelho e o que a Globo já traz', [...lista.values()].filter(urlCandidata).map(idDaUrl), ['700005', '700001']);
definirIdsJaColetados([]);
eq('idDaUrl', idDaUrl(`${BASE}/globoleiloes/x/imoveis/casa/casa-123456`), '123456');

// Judicial, duas praças
const uJ = `${BASE}/imoveis/terreno/terreno-a-t-250-m-jd-exemplo-itanhaem-sp-700001`;
const dJ = parseDetalhe(ler('lote-judicial'), uJ, { agora: HOJE });
const rJ = montarRow(uJ, dJ, T);
eq('judicial: fonte_id, tipo, modalidade', [rJ.fonte_id, rJ.tipo, rJ.modalidade], ['mercadobomvalor_700001', 'terreno', 'judicial']);
eq('judicial: cidade, bairro, coordenadas', [rJ.cidade, rJ.estado, rJ.bairro, rJ.latitude, rJ.longitude], ['Itanhaém', 'SP', 'Jardim Exemplo', -24.18, -46.79]);
eq('judicial: 1ª praça = avaliação, lance, 2ª praça', [rJ.valor_avaliacao, rJ.valor_minimo, rJ.valor_minimo_2], [225771.39, 225771.39, 112885.7]);
eq('judicial: datas com hora de Brasília', [rJ.data_leilao, rJ.data_leilao_2], ['2027-02-04T14:00:00-03:00', '2027-02-25T14:00:00-03:00']);
eq('judicial: edital e matrícula dos anexos', [/edital-exemplo\.pdf$/.test(rJ.link_edital), /matricula-exemplo\.pdf$/.test(rJ.link_matricula), rJ.anexos.map((a) => a.tipo)], [true, true, ['edital', 'matricula']]);
eq('judicial: processo, matrícula, área, fotos', [rJ.numero_processo, rJ.numero_matricula, rJ.area_m2, rJ.fotos.length], ['0000000-00.2020.8.26.0000', '12.345', 250, 2]);
eq('judicial: ônus na descrição, sem HTML', [/Ônus: Av\. 03 - PENHORA/.test(rJ.descricao), /<p>/.test(rJ.descricao)], [true, false]);
eq('judicial: aberto e aprovado na qualidade', [dJ.encerrado, checarQualidade(rJ, { estrito: false }).descartar], [false, false]);
// Depois da 1ª praça vale a 2ª
const dJ2 = parseDetalhe(ler('lote-judicial'), uJ, { agora: new Date('2027-02-10T12:00:00-03:00') });
eq('judicial depois da 1ª praça: lance e data da 2ª', [dJ2.valor_minimo, dJ2.data_leilao, dJ2.valor_minimo_2], [112885.7, '2027-02-25T14:00:00-03:00', null]);

// Resale, praça única
const uR = `${BASE}/imoveis/lote-residencial/lote-a-t-14-22-ha-boa-ventura-sumidouro-rj-700002`;
const dR = parseDetalhe(ler('lote-resale'), uR, { agora: HOJE });
const rR = montarRow(uR, dR, T);
eq('resale: "Lote Residencial" é terreno (não casa)', rR.tipo, 'terreno');
eq('resale: área do título em hectares (não a construída da descrição)', rR.area_m2, 142200);
eq('resale: cidade do JSON inexistente → a do título', [rR.cidade, rR.estado], ['Sumidouro', 'RJ']);
eq('resale: avaliação do evento de 2 lotes não vale para o lote', [rR.valor_avaliacao, rR.valor_minimo], [0, 1200000]);
eq('resale: extrajudicial, leiloeiro do evento, sem coordenada zero', [rR.modalidade, rR.leiloeiro, rR.latitude], ['extrajudicial', 'Leiloeiro Exemplo', undefined]);

// Espelho do Comprei
const uC = `${BASE}/imoveis/apartamento/apto-a-u-100-m-boa-viagem-recife-pe-700003`;
const dC = parseDetalhe(ler('lote-comprei'), uC, { agora: HOJE });
const qC = checarQualidade(montarRow(uC, dC, T), { estrito: false });
eq('comprei: espelho descartado como fora do acervo', [dC.espelhoComprei, qC.descartar, qC.faltando], [true, true, ['fora_do_acervo']]);
eq('comprei: venda direta, avaliação do lote único', [dC.modalidade, dC.valor_avaliacao, dC.valor_minimo], ['venda_direta', 700000, 500000]);
eq('comprei: flag não vai no upsert', Object.keys(montarRow(uC, dC, T)).includes('_espelhoComprei'), false);

// Encerrado
const uE = `${BASE}/imoveis/sala-ou-conjunto-comercial/sala-n-1-taguatinga-df-700004`;
const dE = parseDetalhe(ler('lote-encerrado'), uE, { agora: HOJE });
eq('encerrado: "Não Vendido" encerra mesmo com data futura; DF = Brasília', [dE.encerrado, dE.cidade, dE.estado, dE.tipo], [true, 'Brasília', 'DF', 'comercial']);

// Página sem o JSON
eq('página sem sharedData.lote → null (não "lote vazio")', parseDetalhe('<html><body>Carregando...</body></html>', uE), null);
eq('categorias', ['Fazenda / Sítio / Chácara', 'Casa_Condominio Residencial', 'Galpao Industrial', 'Apartamento Misto', 'Predio Residencial', 'Xyz'].map(tipoDaCategoria), ['rural', 'casa', 'comercial', 'apartamento', 'casa', null]);

// Veículos (23/12)
const { tituloDeVeiculo, cidadeDaDescricao } = await import('../lib/mercadobomvalor-parse.mjs');
const listaV = JSON.stringify({ items: [{ lot_id: 700010, title: 'FIAT/STRADA FIRE 2006/2007', category: 'Picape / Caminhonete', segment: 'Veículos', ends_at: '2099-01-01T00:00:00Z', images: [] }] });
eq('veículo: URL no segmento próprio', extrairUrlsDeLote(listaV).get('700010'), `${BASE}/veiculos/picape-caminhonete/fiat-strada-fire-2006-2007-700010`);
eq('veículo: placa sai do título', tituloDeVeiculo('Fiat/Strada Endurance CS de placa ABC 1D23, 2020/ 2021', 'Sedan'), 'Fiat/Strada Endurance CS, 2020/2021');
eq('veículo: picape RAM ganha a marca', tituloDeVeiculo('RAM 2500 LARAMIE 2012/2012, diesel', 'Picape'), 'DODGE RAM 2500 LARAMIE 2012/2012, diesel');
eq('veículo: moto pela categoria', tituloDeVeiculo('HONDA/XR 200R - 1995/1995', 'Trail ou Big trail'), 'Motocicleta HONDA/XR 200R - 1995/1995');
eq('veículo: cidade na localização, OAB/SP não é cidade', cidadeDaDescricao('Localização: Rua X, nº 1, Jardim Y, Americana/SP, CEP 1, OAB/SP nº 3'), { cidade: 'Americana', estado: 'SP' });
eq('veículo: sem cidade no texto → null', cidadeDaDescricao('OAB/SP nº 3, KM/L'), null);

console.log(falhas ? `\n${falhas} falha(s), ${ok} ok` : `✓ mercadobomvalor-parse: ${ok}/${ok} asserções`);
if (falhas) process.exit(1);
