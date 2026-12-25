// Sites próprios (24/12): Grupo Carvalho, Leilões Freire, Celso Cunha, Rossi e Mayco Santos. Páginas sintéticas no formato real;
// sem placa, telefone, e-mail nem nome de parte.
import * as P from '../lib/sites-proprios-parse.mjs';
import { comFimReal, lotesDoFeed } from '../lib/degrau-feed.mjs';
import { parseDetalhe as detalheLB } from '../lib/leilaobrasil-parse.mjs';
import { ehVeiculoDoFeed } from '../lib/mgl-parse.mjs';
import { veiculoDoLote } from '../lib/veiculo-do-lote.mjs';
import { tipoVeiculo, marcaModeloAno } from '../lib/nordeste-veiculo.mjs';
import { FONTES_VEICULOS } from '../lib/motor/fontes-veiculos.mjs';

let ok = 0, falhas = 0;
const eq = (nome, a, b) => { if (JSON.stringify(a) === JSON.stringify(b)) ok++; else { falhas++; console.error(`✗ ${nome}\n   veio ${JSON.stringify(a)}\n   era  ${JSON.stringify(b)}`); } };
const agora = new Date('2026-12-24T12:00:00-03:00');
const T = P.TENANTS, attr = (o) => JSON.stringify(o).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const rsc = (s) => `<script>self.__next_f.push([1,${JSON.stringify(s)}])</script>`;
const linha = (url, det, t) => veiculoDoLote(P.montarRowVeiculo(url, det, t), { id: P.idDaUrl(url), fonte: t.fonte });

// ── Grupo Carvalho ──
const leilao = (extra = {}) => rsc(`7:["$",{"leilao":${JSON.stringify({ id: 9, name: 'MUNICIPAL - DIREITO A DOCUMENTO', status: 'futuro', cidade: 'UBATUBA', dataHoraEncerramento: '2027-01-11T12:00:00.000Z',
  edital: 'https://x/edital.pdf', Classificacoes: [{ descricao: 'DIREITO A DOCUMENTO' }], LeilaoLogo: { description: 'Prefeitura Municipal de Ubatuba' },
  Lotes: [{ id: 81, titulo: 'HONDA / CB250F TWISTER-VERMELHA-2020 / 2021', descricao: 'HONDA / CB250F TWISTER   -COMBUSTIVEL: "GASOL"', lanceMinimo: 780.6, observacao: 'CONSERVADO', cidade: 'BOLSAO SANTA CRUZ DO RIO PARDO', endereco: 'RODOVIA X, KM 1, SANTA CRUZ DO RIO PARDO - SP.', fotos: ['https://x/1.jpg', 'https://x/2.jpg'] }], ...extra })}}]`);
const lotesC = [...P.detalhesDoCatalogo(leilao(), T.carvalho.base, agora)];
eq('carvalho: um lote', lotesC.length, 1);
eq('carvalho: id sai da URL', P.idDaUrl(lotesC[0][0]), '81');
eq('carvalho: título, valor baixo, cidade e UF', [lotesC[0][1].titulo, lotesC[0][1].valor_minimo, lotesC[0][1].cidade, lotesC[0][1].estado, lotesC[0][1].encerrado], ['HONDA/CB250F TWISTER 2020/2021', 780.6, 'Santa Cruz do Rio Pardo', 'SP', false]);
const vC = linha(lotesC[0][0], lotesC[0][1], T.carvalho).row;
eq('carvalho: linha pronta', [vC?.tipo_veiculo, vC?.status_patio, vC?.fotos?.length, vC?.valor_avaliacao, vC?.fonte_id], ['moto', 'confirmado', 2, null, 'grupocarvalho_veic_81']);
eq('carvalho: evento de sucata fica fora', P.detalhesDoCatalogo(leilao({ name: 'SUCATA PARA DESMONTE' }), T.carvalho.base, agora).size, 0);
eq('carvalho: sessão passada = encerrado', [...P.detalhesDoCatalogo(leilao({ dataHoraEncerramento: '2026-12-01T12:00:00.000Z' }), T.carvalho.base, agora).values()][0].encerrado, true);
eq('carvalho: home pula leilão encerrado', [...P.extrairUrlsDeEvento(`<a href="/leilao/novo/9">x</a><a href="/leilao/velho/8">x</a>${rsc('{"status":"futuro","slug":"novo"},{"status":"encerrado","slug":"velho"}')}`, T.carvalho.base).keys()], ['9']);

// ── Leilões Freire ──
const cartao = (id, s) => `<div class="leilao_titulo"><a href="${T.freire.base}/leilao/${id}">L</a></div><div>${s}</div><div class="home_info_leilao_titulo">L ${s}</div>`;
eq('freire: só leilão aberto', [...P.extrairUrlsDeEvento(cartao(1, 'Suspenso') + cartao(2, 'Aberto para Lances'), T.freire.base).keys()], ['2']);
eq('freire: o select traz todos os lotes', [...P.extrairUrlsDeLote('<option value="0">MOSTRAR TODOS</option><option value="31">LOTE 001</option><option value="32">LOTE 002</option>', T.freire.base).keys()], ['31', '32']);
const freire = (lote = {}, l = {}) => P.parseDetalhe(`<x :data-lote="${attr({ nome: 'RENAULT/KWID ZEN 2, ANO/MODELO 24/25, COR BRANCA A ÁLCOOL.', situacao: 2, valor_lance: '19100.00', valor_avaliacao: '15000.00', midia: '["lotes\\/a.jpeg"]', ...lote })}" :data-leilao="${attr({ titulo: 'PREFEITURA M. DE JOAQUIM GOMES - AL', tipo_leilao_id: 2, data: '2026-12-29T13:00:00.000000Z', arquivo_edital: '[{"download_link":"leiloes\\\\e.pdf"}]', ...l })}"></x>`, `${T.freire.base}/leilao/lote/31`, { agora });
const f = freire();
eq('freire: ficha', [f.titulo, f.valor_minimo, f.valor_avaliacao, f.cidade, f.estado, f.link_foto, f.link_edital, f.encerrado],
  ['RENAULT/KWID ZEN 2 2024/2025', 19100, undefined, 'Joaquim Gomes', 'AL', `${T.freire.base}/storage/lotes/a.jpeg`, `${T.freire.base}/storage/leiloes/e.pdf`, false]);
eq('freire: retirado = encerrado', freire({ situacao: 3 }).encerrado, true);
eq('freire: leilão de terceiros não inventa cidade', freire({}, { titulo: 'LEILÃO DE TERCEIROS' }).cidade, null);
eq('freire: sucata não vira veículo', linha(`${T.freire.base}/leilao/lote/31`, freire({ nome: 'MMC/PAJERO DAKAR SUCATA.' }), T.freire).motivo, 'não é veículo inteiro');

// ── Celso Cunha ──
eq('celso: cada leilão entra inteiro e com o filtro Circulação', [...P.extrairUrlsDeEvento(`<a href="${T.celso.base}/leilao/42/leilao-x">x</a>`, T.celso.base).values()], [`${T.celso.base}/leilao/42/leilao-x`, `${T.celso.base}/leilao/42/leilao-x?situacao=1`]);
eq('celso: cartão de sucata não é aberto', [...P.extrairUrlsDeLote('<div class="item"><a href="/lote/1/a">x</a><p> SUCATA, 2016</p></div><div class="item"><a href="/lote/2/b">x</a><p> </p></div>', T.celso.base).keys()], ['2']);
const celsoHtml = `<div class="box-white title-lote"> SHINERAY/50Q </div><div class="title-leilao"><i></i> Leilão: <a href="/leilao/37/piau">x</a></div><p>Lance atual: R$ 950,00</p><p>Comitente: Município de Piau/MG » Marca: SHINERAY » Ano: 2015/2016 » Tipo de bem: Moto » Pátio: LEILOEIRO Observações</p>`;
const c = P.parseDetalhe(celsoHtml, `${T.celso.base}/lote/5/x`, { agora });
eq('celso: ficha', [c.titulo, c.valor_minimo, c.cidade, c.estado, tipoVeiculo(c.titulo)], ['SHINERAY/50Q 2015/2016', 950, 'Piau', 'MG', 'moto']);
eq('celso: a data vem da página do leilão', [P.eventoCelso(celsoHtml), P.dataEventoCelso('<title>Leilão: X data: 13/01/2027 às 09:30 - Celso</title>')], [`${T.celso.base}/leilao/37/piau`, '2027-01-13T09:30:00-03:00']);
eq('celso: leilão que já passou encerra o lote', [P.comDataDoEvento(c, '2026-12-01T09:00:00-03:00', agora).encerrado, P.comDataDoEvento(c, '2027-01-13T09:30:00-03:00', agora).encerrado], [true, false]);

// ── Rossi ──
const card = (id, t) => `<a class="text-center font-16" href="${T.rossi.base}/lote/detalhe/${id}/X"> ${t} </a>`;
const urlsR = [...P.extrairUrlsDeLote(card(1, '[ VÍDEO ] CAMINHÃO VW 13.150 ANO 2002') + card(2, 'EMPILHADEIRA YALE') + card(3, 'TORNO MECÂNICO'), T.rossi.base).values()];
eq('rossi: o título do cartão decide o que abrir', urlsR.filter(P.candidataVeiculo).map(P.idDaUrl), ['1']);
for (const [t, v] of [['TOYOTA BANDEIRANTES - PRATA - ANO 1983', true], ['VW/GOL CL 1.6 MI ANO 1998/1999', true], ['01 UN. - MOTOR 10 HP 380/660', false], ['EIXO ZF MOD. APL 345/350', false],
  ['CARROCERIA PARA CAMINHÃO TOCO ANO 2010', false], ['VOLVO MOTOR COMPLETO 2012', false], ['Caixa registradora ano 1970', false], ['4 telefones antigos, 2 relógios mecânicos', false]]) eq(`rossi: ${t}`, P.veiculoNoTituloSolto(t), v);
const rossiImovel = P.parseDetalhe(`<h4 class="no-margin-top m-l-15">LEILÃO EXTRAJUD. ALIENAÇÃO FIDUC.–LEI 9.514/97 -APTO Nº 302 DO BL.51 Araras /SP</h4><p>Lance inicial R$ 214.769,29</p><p>Especificações 1º LEILÃO : R$ 214.769,29 Avaliação - Dia 20/01/2027 às 11h00 a 26/01/2027 às 11h00 - 2º LEILÃO : R$ 167.886,85 - Dívida - Dia 26/01/2027 às 11h01 a 15/02/2027 às 12h00 - área total de 94,647 metros quadrados, sendo 41,850 metros quadrados de área real privativa Local do lote Avenida X, 896, COND. Y. Araras, SP - 00000-000 Últimos lances</p><p>Data: 26.01.2027 às 11:00</p><a href="/lote/matricula/5024/9"> &nbsp;Matricula</a>`, `${T.rossi.base}/lote/detalhe/9#x`, { agora });
eq('rossi: imóvel com duas praças', [rossiImovel.titulo, rossiImovel.valor_avaliacao, rossiImovel.valor_minimo, rossiImovel.data_leilao, rossiImovel.data_leilao_2, rossiImovel.area_m2, rossiImovel.cidade, rossiImovel.estado, rossiImovel.link_matricula, rossiImovel.encerrado],
  ['APTO Nº 302 DO BL.51 Araras /SP', 214769.29, 167886.85, '2027-01-26', '2027-02-15', 41.85, 'Araras', 'SP', `${T.rossi.base}/lote/matricula/5024/9`, false]);
eq('rossi: a URL gravada não leva o título', P.montarRow(`${T.rossi.base}/lote/detalhe/9#abc`, rossiImovel, T.rossi).url_lote, `${T.rossi.base}/lote/detalhe/9`);

// ── Arremate ──
const cartaoA = (id, item, ini, fim, valor, cidade = '') => `<div class="meu-card mb-p"><span>ITEM: </span><span class="titulo-item mb-2">${item}</span><div>Início</div><div>${ini} - 06:00:00</div><div>Final</div><div>${fim} - 11:00:00</div><div>Encerramento</div><div>No horário final previsto</div>${cidade ? `<div>Cidade</div><div>${cidade}</div>` : ''}<div>Valor Atual</div><div>R$ ${valor}</div><div>Lance Mínimo</div><div>R$ 100,00</div><a href="detalhes/${id}">Ver detalhes</a></div>`;
const listaA = P.extrairUrlsDeLote(cartaoA(1, 'LEILAO TESTE', '05/10/2026', '05/10/2026', '10,00') + cartaoA(2, 'Lote de Gado Bovino', '21/01/2027', '28/01/2027', '64.598,90') + cartaoA(3, 'Fiorino 2001 com o leiloeiro', '12/02/2027', '24/02/2026', '16.628,00')
  + cartaoA(4, 'CB500 e CG 125', '21/01/2027', '28/01/2027', '25.090,00') + cartaoA(5, 'Apartamento 4 D', '11/02/2027', '08/03/2027', '249.000,00', 'Uruguaiana'), T.arremate.base);
eq('arremate: teste e gado ficam fora', [...listaA.keys()], ['3', '4', '5']);
eq('arremate: só o veículo sozinho é candidato', [...listaA.values()].filter(P.candidataVeiculo).map(P.idDaUrl), ['3']);
const fichaA = P.parseDetalhe('<p>Tipo de Leilão: x</p><p>EXEQUENTE: FULANO EXECUTADO: BELTRANO</p><p>A camionete em mau estado.</p><p>Avaliada em R$16.728,00.</p>', listaA.get('3'), { agora });
eq('arremate: preço, ano errado corrigido e partes fora do texto', [fichaA.titulo, fichaA.valor_minimo, fichaA.data_leilao, /FULANO|BELTRANO/.test(fichaA.descricao), fichaA.encerrado], ['FIAT/Fiorino 2001/2001', 16728, '2027-02-24', false, false]);

// ── Daux ──
const itemD = (id, s) => `<li><div class="datas">02/02/2027</div><a href="/leilao/${id}">x</a><div>${s}</div></li>`;
eq('daux: leilão suspenso não é aberto', [...P.extrairUrlsDeEvento(itemD(310, 'Leilão Suspenso') + itemD(312, 'Aguardando Abertura'), T.daux.base).keys()], ['312']);
const loteD = [...P.extrairUrlsDeLote(`<ul id="lotes"><li><input name='id_lote_477' /><div class="numero_lote">LOTE Único <span>02/03/2027 15:00</span></div><div class="titulo_lote">UMA MOTOCICLETA HONDA/XRE 300</div><div>Lance Inicial: R$ 9.500,00</div></li></ul>`, T.daux.base).values()];
eq('daux: título do lote decide se é veículo', [P.idDaUrl(loteD[0]), P.candidataVeiculo(loteD[0]), P.candidataVeiculo(`${T.daux.base}/leilao/lote/1#UM%20TERRENO`)], ['477', true, false]);
const dx = P.parseDetalhe('<p>DIA E HORA DO ENCERRAMENTO: 02/02/2027 às 15:00 Aguardando Abertura</p><a href="/downloads/leilao/312/arquivo/490">Edital</a><p>Tipo: Judicial Descrição: UM TERRENO COM BENFEITORIAS EM PALHOÇA/SC Valor da Avaliação: R$ 294.364,24 Lance Inicial: R$ 150.000,00</p><p>DESCRIÇÃO DO LOTE Processo nº: 1. Requerente: Fulana de Tal. Interessado: Beltrano. Bem : Im&oacute;vel com área de 319,93m&sup2;. Voltar ao leilão</p>', `${T.daux.base}/leilao/lote/476`, { agora });
eq('daux: ficha sem nome das partes', [dx.cidade, dx.estado, dx.valor_minimo, dx.valor_avaliacao, dx.data_leilao, dx.encerrado, dx.link_edital, /Fulana|Beltrano/.test(dx.descricao)], ['Palhoça', 'SC', 150000, 294364.24, '2027-02-02', false, `${T.daux.base}/downloads/leilao/312/arquivo/490`, false]);
const fichaD = (tipo, titulo, desc) => P.parseDetalhe(`<p>DIA E HORA DO ENCERRAMENTO: 23/02/2027 às 14:00 Aguardando Abertura</p><p>Tipo: ${tipo} Descrição: ${titulo} Lance Inicial: R$ 9.500,00</p><p>DESCRIÇÃO DO LOTE ${desc} Voltar ao leilão</p>`, `${T.daux.base}/leilao/lote/9`, { agora });
const dr = fichaD('Judicial', 'TERRENO COM 30.000,00M², EM SANTO AMARO DA IMPERATRIZ/SC', 'BEM: Um Terreno Rural, com a área de 30.000,00m², Município de Águas Mornas, Comarca de Santo Amaro da Imperatriz/SC. NORTE, com Fulano (Matrícula nº 25.093). Matriculado sob o nº 28.329, do ORI.');
eq('daux: município do bem e matrícula do bem, não a do confrontante', [dr.cidade, dr.estado, dr.numero_matricula, dr.area_m2], ['Águas Mornas', 'SC', '28.329', 30000]);
eq('daux: área do terreno, não a da casa', fichaD('Judicial', 'UM TERRENO COM BENFEITORIAS EM PALHOÇA/SC', 'Bem : Imóvel com casa de alvenaria com aproximadamente 60 m², construída sobre um terreno com área aproximada de 319,93m².').area_m2, 319.93);
const dm = fichaD('Extrajudicial', 'UMA MOTOCICLETA HONDA/XRE 300', 'Bem : Uma Motocicleta HONDA/XRE 300, ANO/MODELO 2015/2015, emplacada em Lages/SC. Avaliação em 01/06/2026: R$ 17.950,00.');
eq('daux: moto sem avaliação no topo; emplacamento não é localização', [dm.titulo, dm.cidade, dm.estado, dm.valor_avaliacao, dm.valor_minimo, dm.modalidade], ['UMA MOTOCICLETA HONDA/XRE 300', null, 'SC', 17950, 9500, 'extrajudicial']);

// ── Mayco Santos ──
const feed = (s, cat = 'Imóveis') => JSON.stringify({ lotes: [{ id: 7, titulo: 'Prédio Comercial (218,50 m²)', descricao: 'Avaliação atualizada: R$ 400.000,00.', categoria: cat, leilao: 'Venda Direta Judicial', lance_minimo: 200000, cidade: 'São Luiz', estado: 'RR', encerramento: '2027-02-26T12:00:00-04:00', situacao: s, url: `${T.mayco.base}/leilao?id=7` }] });
const m = [...P.detalhesDoCatalogo(feed('aberto'), T.mayco.base, agora)][0];
eq('mayco: ficha', [P.idDaUrl(m[0]), m[1].valor_avaliacao, m[1].valor_minimo, m[1].area_m2, m[1].modalidade, m[1].data_leilao, m[1].encerrado], ['7', 400000, 200000, 218.5, 'judicial', '2027-02-26', false]);
eq('mayco: só imóvel; feed ilegível = vazio', [P.detalhesDoCatalogo(feed('aberto', 'Veículos'), T.mayco.base, agora).size, P.detalhesDoCatalogo('<html>', T.mayco.base, agora).size], [0, 0]);

// ── Clique (Degrau): 1900-01-01 = "sem fechamento" ──
const item = (ini) => `<listing><url>https://x.com/lote/itauna-mg-land-rover-evoque-2013/6/</url><start_date>${ini}</start_date>\n<end_date>1900-01-01T00:00:00</end_date></listing>`;
eq('clique: vale o dia do pregão', [lotesDoFeed(item('2027-01-12T10:00:00'), 'https://x.com', { hojeISO: '2026-12-24' }).size, lotesDoFeed(item('2026-01-12T10:00:00'), 'https://x.com', { hojeISO: '2026-12-24' }).size], [1, 0]);
eq('clique: fechamento de verdade não muda', comFimReal('<start_date>2027-01-01T10:00:00</start_date><end_date>2027-01-12T10:00:00</end_date>').includes('2027-01-12'), true);
eq('clique: Land Rover é veículo', ehVeiculoDoFeed('itauna-mg-land-rover-evoque', ''), true);

// ── IBEC: o bem vem no resumo do leilão ──
const ibec = (idResumo) => detalheLB(`<script>var lote = ${JSON.stringify({ id: 881, valorAvaliacao: 727102, valorInicial: 727102, leilao: { titulo: '1ª VARA', judicial: true, stats: { lote: { id: idResumo, bem: { siteTitulo: 'TERRENO URBANO', cidade: 'São Gabriel do Oeste', uf: 'MS' } } } } })};</script>`, 'https://www.ibecleiloes.com.br/eventos/leilao/x/lote/881/x');
eq('ibec: título e cidade do bem', [ibec(881)?.titulo, ibec(881)?.cidade], ['TERRENO URBANO', 'São Gabriel do Oeste']);
eq('ibec: resumo de outro lote não é usado', ibec(5)?.cidade === 'São Gabriel do Oeste', false);

// ── tipo ──
for (const [t, tipo] of [['YAMAHA/YS150 FAZER SED', 'moto'], ['HONDA/CB250F TWISTER', 'moto'], ['HONDA/CIVIC LXS', 'carro'], ['HONDA/CR-V EXL', 'carro'], ['FORD/CARGO 2626', 'caminhao'], ['FORD/KA', 'carro'], ['M.BENZ/L 2219', 'caminhao'], ['M.BENZ / L1620', 'caminhao'], ['MERCEDES BENZ CLASSE A 200', 'carro'], ['IVECO/CURSOR 450E33T', 'caminhao'], ['SUZUKI GT-550cc', 'moto'], ['SUZUKI/GRAND VITARA', 'carro']]) eq(`tipo: ${t}`, tipoVeiculo(t), tipo);
eq('título que começa pela cidade', [marcaModeloAno('ITAÚNA/MG - LAND ROVER EVOQUE 5D - 2013/2013 - Leilão 00005').marca, marcaModeloAno('HONDA/CG 160 FAN 2022/2022').marca], ['LAND ROVER', 'HONDA']);
eq('a fonte está na lista dos veículos', FONTES_VEICULOS.some((x) => x.chave === 'sitesproprios' && x.veiculos), true);

// ── Valero (24/12: saiu da Suporte para site próprio) ──
{
  const B = T.valero.base, lote = (o = {}) => `<h1 class="x">Lote 1 - ${o.nome || 'CASA COM 120 M² CENTRO'}</h1><span class="vl-badge vl-badge-dark">Judicial</span> Centro - Taubaté, SP <span>Matrícula 1.234</span>
    <img src="${B}/storage/lotes/7/fotos/a.png"><div class="vl-lote-desc-body text-muted"><p>${o.desc || 'IMÓVEL: casa com área construída de 120,00 m²'}</p></div>
    <div class="vl-lote-docs"><a href="${B}/storage/leiloes/5/documentos/e.pdf" class="d"> <span><span class="name">Edital</span></span></a><a href="${B}/storage/leiloes/5/documentos/m.pdf" class="d"> <span><span class="name">matrícula taubaté</span></span></a></div>
    Local do bem <p>Rua Um — Centro - Taubaté, SP</p> Ver mais deste leilão <div class="vl-bid-panel"><span class="vl-status-pill"><span class="dot"></span>${o.status || 'Aguardando Início'}</span> <span class="vl-badge">1ª Praça</span></div>
    Avaliação R$ 300.000,00 Lance inicial R$ 300.000,00 Praça Data Valor de Abertura 1ª Praça ${o.p1 || '14/01/27'} 13:30 R$ 300.000,00 2ª Praça 04/02/27 13:30 R$ 150.000,00 ${o.fim || ''}`;
  const u = `${B}/lotes/7/casa-com-120-m-centro`, d = P.parseDetalhe(lote(), u, { agora });
  eq('valero: casa', [d.titulo, d.cidade, d.estado, d.valor_minimo, d.valor_minimo_2, d.data_leilao, d.data_leilao_2, d.numero_matricula, d.encerrado, d.naoImovel],
    ['CASA COM 120 M² CENTRO', 'Taubaté', 'SP', 300000, 150000, '2027-01-14T13:30:00-03:00', '2027-02-04T13:30:00-03:00', '1.234', false, false]);
  eq('valero: documentos e id', [d.link_edital, d.link_matricula, P.montarRow(u, d, T.valero).fonte_id], [`${B}/storage/leiloes/5/documentos/e.pdf`, `${B}/storage/leiloes/5/documentos/m.pdf`, 'valeroleiloes_7']);
  eq('valero: cidade com hífen; sem cidade no quadro, a do nome', [lote().replaceAll('Taubaté, SP</p>', 'Sapucaí-Mirim, MG</p>'), lote({ nome: 'TERRENO CENTRO EM BURITIZAL/SP' }).replace('Rua Um — Centro - Taubaté, SP', 'Rua Um')].map((x) => { const y = P.parseDetalhe(x, u, { agora }); return [y.cidade, y.estado]; }), [['Sapucaí-Mirim', 'MG'], ['Buritizal', 'SP']]);
  const d2 = P.parseDetalhe(lote({ p1: '14/12/26' }), u, { agora });
  eq('valero: 1ª praça vencida, vale a 2ª', [d2.valor_minimo, d2.data_leilao, d2.encerrado], [150000, '2027-02-04T13:30:00-03:00', false]);
  eq('valero: arrematado, suspenso e anúncio do Comprei ficam fora', [{ status: 'Arrematado' }, { status: 'Suspenso' }, { fim: 'https://comprei.pgfn.gov.br/anuncio/detalhe/1' }].map((o) => P.parseDetalhe(lote(o), u, { agora }).encerrado), [true, true, true]);
  const c = P.parseDetalhe(lote({ nome: 'VEÍCULO FIAT UNO 2010/2011', desc: 'VEÍCULO: Fiat Uno. Proprietário: executado FULANO DE TAL (CPF 000.000.000-00). Depositária: Beltrana de Tal (CPF 000.000.000-00). Bem com o executado.' }), `${B}/lotes/8/veiculo-fiat-uno-2010-2011`, { agora });
  eq('valero: nome e CPF de parte não passam; onde o bem está, passa', [/fulano|beltrana|000\.000/i.test(c.descricao), /com o executado/.test(c.descricao), c.naoImovel], [false, true, true]);
  eq('valero: eventos e lotes', [[...P.extrairUrlsDeEvento(`<a href="${B}/leiloes/5/a-b">x</a><a href="${B}/leiloes/agenda">y</a>`, B).keys()], [...P.extrairUrlsDeLote(`<a href="${B}/lotes/7">x</a><a href="${u}">y</a>`, B).values()]], [['5'], [u]]);
}

// ── Camila Gaia, MN e Favareto (24/12) ──
{
  const B = T.camila.base, cartao = (st, extra = '') => `<div class="box-status">JUDICIAL <p>${st}</p></div><p class="descricao">Terreno urbano com 800,00 m², município de Guarapuava/PR.</p><p>1º Leilão</p><p>18/01/2027 as 10:00</p>${extra}`;
  eq('camila: só edital em aberto', [...P.extrairUrlsDeEvento(`${cartao('Em Aberto', '<a href=detalhe-edital/6 class="b">')}${cartao('Encerrado', '<a href=detalhe-edital/5 class="b">')}`, B, agora).values()], [`${B}/detalhe-edital/6`]);
  const u = [...P.extrairUrlsDeLote(cartao('EM ABERTO', '<a href=detalhe-lote/6/1 class="b">'), B, agora).values()][0];
  const corpo = 'DO OBJETO DO LEILÃO (DESCRIÇÃO DETALHADA DO BEM IMÓVEL) Terreno na Comarca de Guarapuava/PR, registrado em nome de Fulano da Silva. Área edificada de 83,80 m²';
  const d = P.parseDetalhe(`<ul><li><a href="https://x.com/e.pdf" />Edital</a></li><li><a href="https://x.com/c.pdf">certidão inteiro teor</a></li></ul><p>Valor de avaliação: R$ 449.596,50</p><p>Lance inicial:R$ 449.596,50</p><p>${corpo}</p><p>${corpo}</p>`, u, { agora });
  eq('camila: terreno com matrícula e sem nome de parte', [d.cidade, d.estado, d.valor_minimo, d.area_m2, d.data_leilao, !!d.link_matricula, /Fulano/.test(d.descricao), d.naoImovel, d.encerrado, P.idDaUrl(u)], ['Guarapuava', 'PR', 449596.5, 800, '2027-01-18T10:00:00-03:00', true, false, false, false, '6-1']);
}
{
  const B = T.mn.base, ev = (id, dia) => `<a href="${B}/show/${id}" class="h"><h4>LEILÃO</h4><li>${dia}</li></a>`;
  eq('mn: leilão que já passou fica fora', [...P.extrairUrlsDeEvento(ev(9, '19/01/2027') + ev(8, '09/12/2026'), B, agora).keys()], ['9']);
  const lista = `<h2>LOTE 001 - 1 - VEÍCULO WV GOL 1.0 , FLEX</h2><a href="${B}/show/lot/1">+</a><h2>LOTE 002 - SUCATA FIAT UNO</h2><a href="${B}/show/lot/2">+</a><h2>LOTE 2.1 - UM TERRENO NA RUA A - QUADRA 07</h2><a href="${B}/show/lot/3">+</a>`;
  const us = [...P.extrairUrlsDeLote(lista, B, agora).values()];
  eq('mn: sucata e terreno não são veículo', us.map(P.candidataVeiculo), [true, false, false]);
  const ficha = (st, texto) => `<h2>LEILÃO - PREFEITURA DE CAICÓ - X - 001/2027<br>PREFEITURA DE CAICÓ</h2><a href="${B}/storage/files/2026-11-05 17:07:48-6a.pdf">EDITAL</a><p>Data:19/01/2027 as 09:00</p><h1>CÓDIGO DO LEILÃO: P</h1><img src="${B}/storage/images/2026 10:46-a.jpg">
    <li>Local do pregão: NATAL/RN</li><li>Status do lote: <p>${st}</p></li><li>Tipo de leilão: Simultâneo</li><li>Avaliação: R$ 12.000,00</li><li>Lance inicial: R$ 12.000,00</li><li>Data: 19/01/2027</li><h2>DESCRIÇÃO DETALHADA</h2><p>${texto}</p><h2>CLASSIFICAÇÃO DE LANCES</h2>`;
  const g = P.parseDetalhe(ficha('aberto', 'VEÍCULO WV GOL 1.0, BRANCA, ANO 2017/2018'), us[0], { agora }), t = P.parseDetalhe(ficha('aberto', 'Um Terreno na Rua A, medindo 200 m², na QUADRA 07'), us[2], { agora });
  eq('mn: carro da prefeitura', [g.titulo, g.cidade, g.estado, g.valor_minimo, g.encerrado, /órgão público/.test(g.descricao), g.link_edital.includes(' ')], ['VW GOL 1.0, FLEX 2017/2018', 'Caicó', 'RN', 12000, false, true, false]);
  eq('mn: terreno; vendido fica fora', [t.titulo, t.area_m2, t.naoImovel, P.parseDetalhe(ficha('arrematado', 'Um Terreno'), us[2], { agora }).encerrado], ['UM TERRENO NA RUA A - QUADRA 07', 200, false, true]);
}
{
  const B = T.favareto.base, lin = (n, nome, est, v) => `<tr id='${n}' class='lista-lotes-par'><td id='obs1' class='obs' > ${nome}</td><td id='estadobem' class='c' >${est}</td><td id='VL${n}' class='c'>${v}</td><td><a onclick='tela_lance(1661,${n})'>Ver Lote</a></td></tr>`;
  const us = [...P.extrairUrlsDeLote(`<h3> 29/12/2026 - Ter&ccedil;a-Feira </h3>${lin(1, 'VW/FOX 1.0 , 2009/2010', '', '11.300,00')}${lin(2, 'FIAT/UNO', 'SUCATA', '900,00')}${lin(3, 'CASE/PLANTADEIRA', '', '')}`, B, agora).values()];
  eq('favareto: sem sucata nem lote sem preço', us.map(P.idDaUrl), ['1661-1']);
  const j = (o = {}) => JSON.stringify({ veiculo: 'VW/FOX 1.0 ', ano: '2009/2010', data: '29/12/2026', grupo: 'Banco X', tipo: 'Automóvel', km: '100', ch: 'SIM', path_foto: 'https://f.com/', foto0: 'a.JPG', debitos: 'FONE: 0', placa: 'A**-***1', ...o });
  const d = P.parseDetalhe(j(), us[0], { agora });
  eq('favareto: carro', [d.titulo, d.valor_minimo, d.cidade, d.data_leilao, d.fotos, /FONE|A\*\*/.test(d.descricao), d.encerrado], ['VW/FOX 1.0 2009/2010', 11300, 'Curitiba', '2026-12-29', ['https://f.com/a.JPG'], false, false]);
  eq('favareto: ficha de outro leilão ou ilegível = sem detalhe', [P.parseDetalhe(j({ data: '13/01/2027' }), us[0], { agora }), P.parseDetalhe('<html>', us[0], { agora })], [null, null]);
}
{
  const B = T.publico.base, lote = (l, desc, o = {}) => ({ Leilao: l, Lt: 1, Slt: 1, Desc: desc, ...o });
  const dados = { leiloes: [{ id: '26.193', titulo: 'JUSTIÇA', resumo: '' }, { id: '22.190', titulo: 'COMPREI', resumo: 'PGFN' }, { id: '26.110', titulo: 'CAIXA ECONÔMICA FEDERAL', resumo: '' }], lotes: [lote('26.193', 'PORTO ALEGRE (RS): CASA'), lote('22.190', 'X'), lote('26.110', 'Y'), lote('99.999', 'FORA DA AGENDA')] };
  const us = [...P.extrairUrlsDeLote(JSON.stringify(dados), B, agora).values()];
  eq('publico: Comprei, Caixa e leilão fora da agenda não entram', us.map(P.idDaUrl), ['26193-1-1']);
  eq('publico: lista ilegível = nada', P.extrairUrlsDeLote('<html>erro</html>', B, agora).size, 0);
  const A = 'https://arquivos.leiloeiropublico.com.br', ficha = ({ classe, datas, bem = 'CASA 80,00 m²', st = 'Lances Abertos', texto = '' }) => `<p>Venda Pública:</p><p>26.193</p><p>${classe}</p><p>Título:</p><p>Casa</p>${datas.map((d) => `<p>Data:</p><p>${d}</p>`).join('')}
    <p>Comitente:</p><p>1ª VARA (26.193)</p><p>Valor de Avaliação:</p><p>R$ 80.000,00</p><p>Oferta Mínima:</p><p>R$ 60.000,00</p><p>Status:</p><p>${st}</p>
    <img src="${A}/Foto/2026/26.193/Lote.1.1/1b.jpg"><img src="${A}/Foto/2026/26.193/Lote.2.1/1b.jpg"><button onclick="window.open('${A}/Edital/2026/26.193/Lote.1/edital.pdf')">Edital</button>
    <button onclick="window.open('${A}/Mapa//2026/26.193/Lote.1.1/mapa.pdf')"><i></i> Matrícula do Imóvel</button><p>Descrição</p><p>PORTO ALEGRE (RS): ${bem}</p><p>Oportunidade: imóvel barato</p><p>Matrícula 104.503 (3ª ORI):</p><p>${texto}</p><p>Condições Gerais da Venda Pública:</p><p>regra</p><p>Visitação</p><p>PORTO ALEGRE (RS): Rua A, 10. Consulte sobre Visitação</p>`;
  const duas = { classe: '(Judicial; Online )', datas: ['22/01/2027 13:30 (1° Leilão)', '29/01/2027 13:30 (2° Leilão)'], texto: '1º Leilão: 22/01/2027 às 13h30 – R$ 80.000,00 (x) | 2º Leilão: 29/01/2027 às 13h30 – R$ 60.000,00' };
  const le = (o, quando = agora) => P.parseDetalhe(ficha(o), us[0], { agora: quando }), d = le(duas), linha = P.montarRow(us[0], d, T.publico);
  eq('publico: duas praças, cada uma com o seu preço', [d.valor_minimo, d.valor_minimo_2, d.data_leilao.slice(0, 16), d.data_leilao_2.slice(0, 16), d.modalidade, d.encerrado], [80000, 60000, '2027-01-22T13:30', '2027-01-29T13:30', 'judicial', false]);
  eq('publico: matrícula do botão, edital e só as fotos do lote', [linha.link_matricula, linha.link_edital, linha.numero_matricula, d.fotos], [`${A}/Mapa//2026/26.193/Lote.1.1/mapa.pdf`, `${A}/Edital/2026/26.193/Lote.1/edital.pdf`, '104.503', [`${A}/Foto/2026/26.193/Lote.1.1/1b.jpg`]]);
  eq('publico: endereço entra; propaganda e regra geral não', [/Local do bem: Rua A, 10/.test(d.descricao), /Oportunidade|regra/.test(d.descricao)], [true, false]);
  const v = le({ classe: '(Judicial; Venda Direta)', datas: ['Até 01/03/2027'], st: 'Em V. Direta', bem: 'IMÓVEL 250,00 m²', texto: 'Uma casa de morada' });
  eq('publico: venda direta não tem data; o tipo sai do texto', [v.modalidade, v.data_leilao, v.valor_minimo, v.encerrado, v.tipo, /Venda direta judicial/.test(v.descricao)], ['venda_direta', null, 60000, false, 'casa', true]);
  eq('publico: passada a 1ª praça vale a 2ª; passadas as duas ou arrematado, encerra', [le(duas, new Date('2027-01-25T12:00:00Z')).valor_minimo, le(duas, new Date('2027-02-25T12:00:00Z')).encerrado, le({ ...duas, st: 'Arrematado' }).encerrado], [60000, true, true]);
  eq('publico: casa do vizinho não muda o tipo', le({ ...duas, bem: 'IMÓVEL 200,00 m²', texto: 'confronta com a casa nº 187' }).tipo, null);
  eq('publico: metragem citada numa penhora não é a do imóvel', le({ ...duas, bem: 'CASA 3 PAVIMENTOS', texto: 'R.3 penhora sobre fração com 30.000 m²' }).area_m2, 0);
  const placa = le({ ...duas, bem: 'VEÍCULO NISSAN FRONTIER 2003 · PLACA ABC1D23 · CENTRO' });
  eq('publico: carro sem a placa no título; sem cidade no nome, vale a da visitação', [placa.titulo, P.parseDetalhe(ficha(duas).replace('<p>PORTO ALEGRE (RS): CASA 80,00 m²</p>', '<p>SEMI-REBOQUE SR/GUERRA</p>'), us[0], { agora }).cidade], ['NISSAN FRONTIER 2003 - Porto Alegre/RS', 'Porto Alegre']);
  eq('publico: página sem ficha = sem detalhe', P.parseDetalhe('<html>erro</html>', us[0], { agora }), null);
}

console.log(`${falhas ? '✗' : '✓'} sites-proprios: ${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
