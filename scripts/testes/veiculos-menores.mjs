// Veículos do Grupo Lance e dos sites menores (23/12). Páginas sintéticas no formato real; sem dado pessoal nem placa real.
import { limparNome, turaniUrls, marcusEventos, marcusDetalhe, ofertaUrls, ofertaDetalhe, leiloarDetalhe, botelhoDetalhe, comTituloLimpo } from '../lib/veiculos-menores.mjs';
import * as GL from '../lib/grupolance-veiculo.mjs';
import { idDaUrl as idOferta } from '../lib/suporte-oferta-parse.mjs';
import { veiculoDoLote } from '../lib/veiculo-do-lote.mjs';
import { FONTES_VEICULOS } from '../lib/motor/fontes-veiculos.mjs';

let ok = 0, falhas = 0;
const eq = (nome, a, b) => { if (JSON.stringify(a) === JSON.stringify(b)) ok++; else { falhas++; console.error(`✗ ${nome}\n   veio ${JSON.stringify(a)}\n   era  ${JSON.stringify(b)}`); } };
const agora = new Date('2026-12-23T12:00:00-03:00');

// ── título ──
for (const [de, para] of [
  ['GM/CORSA WIND, RENAVAM 000000000, Fab/Mod 1997/1997, cor preta', 'GM/CORSA WIND 1997/1997'],
  ['CARGA SEMI-REBOQUE, marca SR/FACCHINI SRF BT, ano de fabricação 2007, modelo 2008 - Cor Prata', 'CARGA SEMI-REBOQUE, marca SR/FACCHINI SRF BT 2007/2008'],
  ['DIREITOS DO VEÍCULO GM/S10 Executive, ano/modelo 2010/2011, cor prata', 'Direitos sobre GM/S10 Executive 2010/2011'],
  ['Direitos e Ações Sobre I/ford Fusion Awd, Ano/modelo 2012/2013', 'Direitos sobre ford Fusion Awd 2012/2013'],
  ['Renault Sandero automático 10 16V, modelo/ano 2012, Alcool/Gasolina', 'Renault Sandero automático 10 16V 2012/2012'],
  ['VW/8.150E DELIVERY, ano 2011', 'Caminhão VW/8.150E DELIVERY 2011/2011'],
  ['Citroen C4 Exclusive (2.0 Flex 16v 5p Automático), Ano/modelo 2011/2012', 'Citroen C4 Exclusive (2.0 Flex 16v 5p Automático) 2011/2012'],
  ['Ford Fiesta Flex', 'Ford Fiesta Flex'],
]) eq(de, limparNome(de), para);

// ── Turani ──
eq('turani: cartão de veículo entra, encerrado não', [...turaniUrls('<a href="/veiculos/11-uno" class="cartao">x</a><a href="/veiculos/12-gol" class="cartao"><small>ENCERRADO</small></a><a href="/imoveis/13-casa" class="cartao">x</a>').keys()], ['11']);

// ── Marcus Vinícius ──
eq('marcus: só leilão de veículo', [...marcusEventos('<a href="leilao/1/prefeitura-veiculos-e-maquinas" class="lc" data-busca="PREFEITURA (veículos)"></a><a href="leilao/2/terreno" class="lc" data-busca="terreno urbano"></a>').keys()], ['1']);
const mv = marcusDetalhe(`<article class="lo"><h1>Um veículo VW Gol MB5 1.6, ano: 2018/2019 - cor: branca, 4 portas</h1><p class="lo-leilao"><a href="leilao/1/x">PREFEITURA MUNICIPAL DE UBAÍ - MG (veículos)</a></p>
<button data-full="upload/img/2026/12/afull.jpg"></button><section class="lo-descricao"><h2>Descrição</h2><p>Um veículo VW Gol MB5 1.6, ano: 2018/2019 - cor: branca, 4 portas</p></section>
<span class="lc-status lc-status-breve">Em breve</span><span class="lo-valor-rotulo">Valor <span class="htmlAtual">inicial</span></span> <strong>R$ <span class="currentBidAmount">4.000,00</span></strong>
<div><dt>Leilão</dt><dd>12/01/2027 às 08h<br><small>até 25/01/2027 às 14h</small></dd></div>`, 'https://www.marcusviniciusleiloes.com.br/item/5/lote-01/gol', { agora });
eq('marcus: fase única dá valor e data', [mv.titulo, mv.valor_minimo, mv.data_leilao, mv.encerrado], ['VW Gol MB5 1.6 2018/2019', 4000, '2027-01-25T14:00:00-03:00', false]);
eq('marcus: bem da prefeitura confirma o pátio', veiculoDoLote({ ...mv, url_lote: 'https://x/item/5' }, { id: '5', fonte: 'MARCUSVINICIUS' }).row?.status_patio, 'confirmado');

// ── Suporte "oferta" ──
const uOf = '/oferta/leilao/veiculos/carros/7/id-7/fiat-uno';
eq('oferta: só link de veículo', [...ofertaUrls(`<a href="${uOf}"></a><a href="/oferta/leilao/imoveis/casas/8/id-8/casa"></a>`, 'https://x.com.br')], [['7', `https://x.com.br${uOf}`]]);
eq('oferta: id do veículo', idOferta(`https://x.com.br${uOf}`), '7');
const S = 'https://static.suporteleiloes.com.br/x/bens';
const of = ofertaDetalhe(`<script>var lote = {"id":7,"titulo":"FIAT/UNO MILLE, ANO 2012/2013","valorInicial":9000,"status":1,"descricao":"carro"};\nvar leilao = {"judicial":true,"leiloeiroUf":"PR"};</script><img src="${S}/7/arquivos/a.jpg"><img src="${S}/7/arquivos/b.jpg"><img src="${S}/9/arquivos/outro.jpg">`, `https://x.com.br${uOf}`);
eq('oferta: fotos só deste bem', [of.titulo.toUpperCase(), of.valor_minimo, of.fotos.length], ['FIAT/UNO MILLE 2012/2013', 9000, 2]);

// ── Leiloar, Botelho, sem cidade ──
eq('leiloar: nome vem da descrição', leiloarDetalhe(() => ({ titulo: 'Bem - Itabuna/BA', cidade: 'Itabuna', estado: 'BA', descricao: 'LEILÃO DE BENS EMPRESA TAL. CAMINHÃO SCANIA P360, COR BRANCA, ANO/MODELO 2012/2013; var loteEl = 1' }))('', '').titulo, 'CAMINHÃO SCANIA P360 2012/2013');
eq('botelho: nome inteiro, não o tipo de imóvel', botelhoDetalhe(() => ({ titulo: 'Sala comercial - Byd Song', descricao: 'Veículo I/BYD SONG PRO, ano fabricação: 2025, ano modelo: 2026, cor azul. Avaliado em R$ 1,00' }))('', '').titulo, 'BYD SONG PRO 2025/2026');
eq('UF pelo tribunal só no Sul', ['21', '26'].map((t) => comTituloLimpo(() => ({ titulo: 'GM/Corsa 1997/1997', descricao: `Processo 0000000-00.2023.8.${t}.0041.` }))('', '').estado), ['RS', null]);

// ── Grupo Lance ──
const card = (id, cat, titulo, pracas) => `<div class="card-item col" data-key="${id}"><a class="card-title" href="/sp/santos/veiculos/${cat}/x-${id}" title="${titulo}" data-pjax="0">t</a><div class="card-price"> R$ 9.000,00</div><a href="/leiloes/judiciais">Judicial</a><a class="card-locality" href="#" title="Santos, SP">Santos</a>${pracas.map(([a, b, v]) => `<ol class="card-instance-date"> <li>${a}</li> <li>${b}</li> <li class="x">${v}</li> </ol>`).join('')}</div>`;
const lista = card(1, 'carros', 'Veículo GM/Corsa, cor prata, ano/modelo 2004/2004', [['01/12/2026 às 12:00', '03/12/2026 às 08:00', 'R$ 18.000,00'], ['03/12/2026 às 08:00', '24/02/2027 às 08:00', 'R$ 9.000,00']])
  + card(2, 'caminhoes', 'M.BENZ/LS 1938, Diesel, 2000/2000', [['01/01/2027 às 08:00', '10/01/2027 às 08:00', 'R$ 80.000,00'], ['10/01/2027 às 08:00', '10/02/2027 às 08:00', 'R$ 40.000,00']]);
const urls = GL.extrairUrlsDeLote(lista);
eq('grupolance: lista', [...urls.keys()], ['1', '2']);
const pag = (id) => `<body>Descrição do lote RELAÇÃO DO BEM: carro usado. Valor da avaliação: R$ 18.000,00 Veja também outros <img src="https://cdn.grupolance.com.br/batches/90/${id}/a.jpeg"><img src="https://cdn.grupolance.com.br/batches/90/${id}/a_thumb.jpeg"><img src="https://cdn.grupolance.com.br/batches/90/999/b.jpeg"><a href="//cdn.grupolance.com.br/batches/90/${id}/Grupo_Lance_edital_${id}.pdf?v=1">x</a></body>`;
const g1 = GL.parseDetalhe(pag(1), urls.get('1'), { agora }), g2 = GL.parseDetalhe(pag(2), urls.get('2'), { agora });
eq('grupolance: 1ª praça passou, vale a 2ª', [g1.titulo, g1.valor_minimo, g1.valor_avaliacao, g1.data_leilao, g1.valor_minimo_2, g1.modalidade], ['GM/Corsa 2004/2004', 9000, 18000, '2027-02-24T08:00:00-03:00', null, 'judicial']);
eq('grupolance: foto deste lote, sem miniatura, e edital', [g1.fotos.length, g1.anexos], [1, [{ tipo: 'edital', nome: 'Edital', url: 'https://cdn.grupolance.com.br/batches/90/1/Grupo_Lance_edital_1.pdf' }]]);
eq('grupolance: caminhão pela categoria, duas praças', [g2.titulo, g2.valor_minimo, g2.valor_minimo_2], ['Caminhão M.BENZ/LS 1938 2000/2000', 80000, 40000]);
eq('grupolance: depois da última praça, encerrado', GL.parseDetalhe(pag(1), urls.get('1'), { agora: new Date('2027-03-01') }).encerrado, true);

eq('leiloar: tenant na raiz usa o catálogo dele', FONTES_VEICULOS.find((f) => f.chave === 'leiloar').veiculos.tenants.find((t) => t.fonte === 'FLAVIOCOSTA').catalogoVeiculos, '/');
const chaves = FONTES_VEICULOS.map((f) => f.chave);
eq('todas registradas no coletor', ['grupolance', 'turani', 'botelho', 'benedetto', 'marcusvinicius', 'suporteoferta', 'eleiloes', 'baston', 'leiloar'].filter((c) => !chaves.includes(c)), []);
console.log(`${ok} ok, ${falhas} falha(s)`);
process.exit(falhas ? 1 : 0);
