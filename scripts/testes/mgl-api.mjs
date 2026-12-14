// MGL pela API de busca (14/12) — fixture: 4 lotes reais do GetBusca (Fernando + 1 "comprei" do Jonas), sem as partes do processo.
import fs from 'fs';
import { lerBusca, detDoLote, detsDeImovel, urlsDeImovel, urlsDeVeiculo, detsDeVeiculo, ehAberto, dataApi, tituloVeiculo } from '../lib/mgl-api.mjs';
import { documentosDoHtml } from '../lib/mgl-parse.mjs';

let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const p = JSON.stringify(a) === JSON.stringify(b); p ? ok++ : falhas++; if (!p) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

const txt = fs.readFileSync(new URL('./fixtures/mgl-busca.json', import.meta.url), 'utf8');
const B = 'https://www.fernandoleiloeiro.com.br';
const agora = new Date('2026-12-14T12:00:00-03:00');

eq('lê a busca', lerBusca(txt)?.lotes.length, 4);
eq('HTML não é busca', lerBusca('<html>'), null);
eq('data 1900 = sem praça', dataApi('1900-01-01T00:00:00'), null);
eq('data com fuso de Brasília', dataApi('2026-12-16T13:00:00'), '2026-12-16T13:00:00-03:00');

// Imóveis: os dois abertos; o veículo e o "comprei-" (vitrine da PGFN) ficam fora.
eq('imóveis enumerados', [...urlsDeImovel(txt, B).keys()].sort(), ['231056', '231343']);
eq('url do lote', urlsDeImovel(txt, B).get('231056'), `${B}/lote/secretaria-de-gestao-e-governo-digital-do-estado-sao-paulo/231056/`);
eq('veículo enumerado', [...urlsDeVeiculo(txt, B).keys()], ['228346']);

const lotes = lerBusca(txt).lotes;
const rural = detDoLote(lotes.find((l) => l.ID_Leiloes_Lote === 231056), B, agora);
eq('praça só com encerramento', [rural.data_leilao, rural.valor_minimo, rural.valor_avaliacao], ['2026-12-16T13:00:00-03:00', 500000, 500000]);
eq('cidade/UF da API', [rural.cidade, rural.estado], ['Chavantes', 'SP']);
eq('foto do site', /^https:\/\/www\.fernandoleiloeiro\.com\.br\/imagens-complete\/605x487\/.+\.jpg$/.test(rural.link_foto), true);
// Encerramento 1900 nas duas praças: a data é a ABERTURA (86% dos imóveis do Fernando em 14/12).
const araguari = detDoLote(lotes.find((l) => l.ID_Leiloes_Lote === 231343), B, agora);
eq('praça pela abertura', [araguari.data_leilao, araguari.data_leilao_2], ['2027-02-03T13:00:00-03:00', '2027-02-17T13:00:00-03:00']);
eq('1ª praça corrente: valor da 1ª', araguari.valor_minimo, 206063.22);
eq('judicial', araguari.modalidade, 'judicial');
// Depois da 1ª praça, vale a 2ª.
const depois = detDoLote(lotes.find((l) => l.ID_Leiloes_Lote === 231343), B, new Date('2027-02-10T12:00:00-03:00'));
eq('2ª praça corrente', depois.data_leilao, '2027-02-17T13:00:00-03:00');
eq('praças vencidas = encerrado', detDoLote(lotes.find((l) => l.ID_Leiloes_Lote === 231056), B, new Date('2027-01-01')).encerrado, true);
// Pregão do dia (só abertura): segue aberto até o fim do dia da abertura, fecha no dia seguinte.
const pregao = { URLlote: 'lote/emdec/230323/', ID_Leiloes_Lote: 230323, Lote: 'EMDEC - HONDA NX 350', GetLoteRealTime: [{ StatusLote: 'Aguardando o Inicio',
  DataHoraAberturaPrimeiraPraca: '2026-12-14T09:00:00', DataHoraEncerramentoPrimeiraPraca: '1900-01-01T00:00:00', ValorMinimoLancePrimeiraPraca: 1200 }] };
eq('pregão do dia: aberto às 12h', detDoLote(pregao, B, new Date('2026-12-14T12:00:00-03:00')).encerrado, false);
eq('pregão do dia: data é a abertura', detDoLote(pregao, B, new Date('2026-12-14T12:00:00-03:00')).data_leilao, '2026-12-14T09:00:00-03:00');
eq('pregão do dia: encerrado no dia seguinte', detDoLote(pregao, B, new Date('2026-12-15T08:00:00-03:00')).encerrado, true);
eq('arrematado não é aberto', ehAberto({ GetLoteRealTime: [{ StatusLote: 'Arrematado' }] }), false);
eq('aguardando é aberto', ehAberto({ GetLoteRealTime: [{ StatusLote: 'Aguardando o Inicio' }] }), true);
eq('dets = urls', [...detsDeImovel(txt, B).keys()].length, 2);

// Veículo: o título começa na marca, sem o "CIDADE/UF - ".
eq('título de veículo', [...detsDeVeiculo(txt, B).values()][0].titulo.startsWith('FIAT Palio Fire Economy'), true);
eq('título sem prefixo segue igual', tituloVeiculo('HONDA CG 150'), 'HONDA CG 150');

// Documentos pela página do lote (parte que o servidor entrega pronta).
const html = `<div class="dg-lote-anexos"><a href="https://www.fernandoleiloeiro.com.br/preview/aa.pdf" target="_blank"><span></span> Edital do Leil&#xE3;o</a>
<a href="/preview/bb.pdf">Matrícula do imóvel</a></div><p>Comissão do Leiloeiro: 5,00 %</p>`;
const d = documentosDoHtml(html, `${B}/lote/x/1/`);
eq('edital pelo rótulo', d.link_edital, 'https://www.fernandoleiloeiro.com.br/preview/aa.pdf');
eq('matrícula pelo rótulo', d.link_matricula, 'https://www.fernandoleiloeiro.com.br/preview/bb.pdf');
eq('comissão', d.comissao_pct, 5);

console.log(falhas ? `\n${falhas} falha(s), ${ok} ok` : `✓ mgl-api: ${ok}/${ok} asserções`);
if (falhas) process.exit(1);
