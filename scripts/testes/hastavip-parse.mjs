// Rede Hasta VIP (Erico Sobral, Tassiana Menezes) — contra HTML REAL baixado em 07/12. Fixtures:
// scripts/testes/fixtures/hastavip-* (home e leilão do site; anúncios do portal leilaovip.com.br).
import fs from 'fs';
import { TENANTS, extrairUrlsDeEvento, extrairUrlsDeLote, idDaUrl, urlPortal, parseDetalhe, montarRow } from '../lib/hastavip-parse.mjs';

const F = (n) => fs.readFileSync(new URL(`./fixtures/${n}.html`, import.meta.url), 'utf8');
const AGORA = new Date('2026-12-07T11:30:00-03:00');
const E = TENANTS.ericosobral;
let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const passou = JSON.stringify(a) === JSON.stringify(b); passou ? ok++ : falhas++; if (!passou) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

// ── Enumeração ──
const ev = extrairUrlsDeEvento(F('hastavip-erico-home'), E.base);
eq('home: 6 leilões', [...ev.keys()].sort(), ['87174', '87201', '87246', '87260', '87262', '87275']);
eq('home: o sufixo da 2ª praça fica no caminho', ev.get('87174'), 'https://www.ericosobral.com.br/leilao/87174%20-%20(02)');
const lt = extrairUrlsDeLote(F('hastavip-tassiana-leilao-veiculos'), TENANTS.tassiana.base);
eq('leilão: forma "/leilao/<ev> - (02)/lote/<id>"', [...lt.keys()], ['968325', '968326', '968327']);
eq('id das 3 formas de URL', [
  idDaUrl('https://www.ericosobral.com.br/lote/imovel-area-rural-zona-rural-sao-joao-do-piaui-piaui-960928'),
  idDaUrl('https://www.ericosobral.com.br/leilao/87275/lote/961496'),
  idDaUrl([...lt.values()][0]),
], ['960928', '961496', '968325']);
eq('url do portal', urlPortal('https://www.ericosobral.com.br/leilao/87275/lote/961496'), 'https://www.leilaovip.com.br/externo/961496');

// ── Duas praças, sem rótulo "Avaliação": a 1ª praça é a avaliação; a 2ª (hoje 15:15) é a vigente ──
const u2 = 'https://www.ericosobral.com.br/lote/area-rural-com-1155ha-zona-rural-02-961404';
const d2 = parseDetalhe(F('hastavip-anuncio-2pracas'), u2, { agora: AGORA });
const r2 = montarRow(u2, d2, E);
eq('2 praças: fonte_id', r2.fonte_id, 'ericosobral_961404');
eq('2 praças: título sem " - (02)"', r2.titulo, 'Área Rural, com 1.155ha - Zona Rural');
eq('2 praças: cidade/UF do campo, com acento', [r2.cidade, r2.estado], ['Baixa Grande do Ribeiro', 'PI']);
eq('2 praças: avaliação = 1ª praça, mínimo = 2ª', [r2.valor_avaliacao, r2.valor_minimo], [697227.76, 348613.88]);
eq('2 praças: data vigente = 2ª', r2.data_leilao, '2026-12-07T15:15:00-03:00');
eq('2 praças: aberto', d2.encerrado, false);
eq('2 praças: judicial, edital e matrícula', [r2.modalidade, !!r2.link_edital, !!r2.link_matricula], ['judicial', true, true]);
eq('2 praças: depois da 2ª, encerrado', parseDetalhe(F('hastavip-anuncio-2pracas'), u2, { agora: new Date('2026-12-08T10:00:00-03:00') }).encerrado, true);

// ── Leilão único, com "Avaliação" ──
const u1 = 'https://www.ericosobral.com.br/lote/imovel-area-rural-zona-rural-sao-joao-do-piaui-piaui-960928';
const r1 = montarRow(u1, parseDetalhe(F('hastavip-anuncio-unico'), u1, { agora: AGORA }), E);
eq('único: cidade', [r1.cidade, r1.estado], ['São João do Piauí', 'PI']);
eq('único: valores e data', [r1.valor_avaliacao, r1.valor_minimo, r1.data_leilao, r1.data_leilao_2], [160000, 160000, '2026-12-11T10:00:00-03:00', null]);
eq('único: área (202,60 ha)', r1.area_m2, 2026000);
eq('único: matrícula do texto', r1.numero_matricula, '7.590');
eq('único: foto do carrossel', /armazupleilaovipprd.*\.jpg$/.test(r1.link_foto || ''), true);
eq('único: descrição com endereço e processo', /^Endereço: DATA BOA VISTA[\s\S]*Processo nº 0001022-07\.2024\.5\.22\.0102$/.test(r1.descricao), true);

// ── Venda direta: sem data, segue aberta ──
const uv = 'https://www.tassianamenezes.com.br/lote/x-964636';
const dv = parseDetalhe(F('hastavip-anuncio-venda-direta'), uv, { agora: AGORA });
eq('venda direta: modalidade, valores, aberta', [dv.modalidade, dv.valor_avaliacao, dv.valor_minimo, dv.data_leilao, dv.encerrado], ['venda_direta', 8000000, 4000000, null, false]);

// ── Veículo (categoria "Pesados") ──
eq('veículo: não é imóvel', parseDetalhe(F('hastavip-anuncio-veiculo'), 'https://www.ericosobral.com.br/leilao/87275/lote/961496', { agora: AGORA }).naoImovel, true);
eq('página que não é anúncio → null', parseDetalhe('<html>canal</html>', u1), null);

console.log(falhas ? `✗ hastavip: ${falhas} falha(s), ${ok} ok` : `✓ hastavip: ${ok} casos`);
process.exit(falhas ? 1 : 0);
