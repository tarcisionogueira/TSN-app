// ZUK — card a partir da página do lote (15/11): coletar os lotes do mapa que a lista de cards não traz.
import assert from 'node:assert/strict';
import { cardDoDetalheZuk, pagamentoZuk } from '../lib/zuk-detalhe.mjs';

const canon = 'https://www.portalzuk.com.br/imovel/pr/curitiba/mossungue/rua-paulo-gorski-2165/38212-239033';
const tituloPagina = 'Leilão de Apartamento Duplex - Mossunguê - Curitiba/PR cod: 239033 | Zuk';
// Texto real (recon 24/09, zuk-pracas.mjs) + o "Em leilão pelo valor de" do HTML cru de 15/11.
const texto = 'Imóvel ocupado Em leilão pelo valor de R$ 1.812.000,00 Lance mínimo: 1º Leilão 16/09/26 às 11h10 R$ 752.000,00 '
  + '2º Leilão 18/09/26 às 11h10 40 R$ 451.200,00 Valor de avaliação R$ 1.900.000,00 Comissão do leiloeiro 5% R$ 37.600,00';
const c = cardDoDetalheZuk({ canonical: canon, tituloPagina, ogImage: 'https://imagens.portalzuk.com.br/x.jpg', texto });
assert.equal(c.href, canon);
assert.equal(c.title, 'Apartamento Duplex - Mossunguê - Curitiba/PR');
assert.equal(c.tipo, 'Apartamento Duplex');
assert.equal(c.ocup, 'Imóvel ocupado');
assert.equal(c.img, 'https://imagens.portalzuk.com.br/x.jpg');
assert.ok(c.valores.includes('R$ 451.200,00') && c.valores.includes('R$ 1.900.000,00'), 'praças e avaliação');
assert.ok(!c.valores.includes('R$ 37.600,00'), 'comissão (R$ solto) não entra');

// Judicial: o comitente vai no title (o mapeamento decide a modalidade por ele).
const j = cardDoDetalheZuk({ canonical: canon, tituloPagina, texto: 'Comitente Tribunal de Justiça do Estado de São Paulo. Leilão Único 10/12/26 às 10h00 R$ 300.000,00' });
assert.match(j.title, /Tribunal de Justiça do Estado de São Paulo$/);
assert.deepEqual(j.valores, ['R$ 300.000,00']);

// Sem URL canônica (casca, erro) ou sem valor do lote → null, nunca card vazio.
assert.equal(cardDoDetalheZuk({ canonical: 'https://www.portalzuk.com.br/', tituloPagina, texto }), null);
assert.equal(cardDoDetalheZuk({ canonical: canon, tituloPagina, texto: 'Comissão R$ 37.600,00' }), null);
assert.equal(cardDoDetalheZuk(), null);
// 02/12 (#557): FORMAS DE PAGAMENTO — textos reais de 5 lotes ativos (innerText, 02/12).
const CAB = 'Formas de pagamento oferecida(s) pelo comitente vendedor ';
const FIM = ' As formas de pagamento nos leilões são operações oferecidas diretamente do comitente vendedor ao arrematante do leilão. A Zuk não oferece serviços financeiros.';
const p420 = pagamentoZuk('Lance mínimo R$ 120.000,00 ' + CAB + 'À Vista e sem desconto. xx Sinal de 20% e o saldo em 420 parcelas mensais - válido apenas para arrematação com valor acima de R$ 90.000,00 (demais condições consulte o edital).' + FIM + ' Vai financiar? Leia antes de dar o lance!');
assert.deepEqual([p420.parcelamentoPermitido, p420.parcelas], [true, 420], '38315-239603: 20% + 420 parcelas');
assert.ok(!/As formas de pagamento|Vai financiar/.test(p420.texto), 'o texto para no aviso da Zuk');
const p3 = pagamentoZuk(CAB + 'À Vista e sem desconto. 3x Em 3 parcelas mensais - Sinal de 21% e o saldo em 3 parcelas mensais sem juros + correção pelo IGP-M.' + FIM);
assert.deepEqual([p3.parcelamentoPermitido, p3.parcelas], [true, 3], '38365-239991: 3 parcelas');
const pv = pagamentoZuk(CAB + 'À Vista e sem desconto.' + FIM);
assert.deepEqual([pv.parcelamentoPermitido, pv.parcelas, pv.texto], [false, null, 'À Vista e sem desconto.'], 'só à vista');
const pc = pagamentoZuk(CAB + 'À Vista e sem desconto. ?x Condições de financiamento mediante consulta, com juros a partir de 1,19% a.m. (Tabela Price) + IPCA' + FIM);
assert.deepEqual([pc.parcelamentoPermitido, pc.financiamentoSobConsulta], [false, true], 'financiamento "mediante consulta" não garante parcelamento');
const pj = pagamentoZuk(CAB + 'À vista (não admite utilização de carta de crédito). 30x * Para envio de propostas condicionais parceladas em até 30 parcelas, vide opção Propostas Parceladas disponível à partir de 04/12/2026 às 14h40.' + FIM);
assert.deepEqual([pj.parcelamentoPermitido, pj.parcelas, pj.propostaParceladaCondicional], [false, 30, true], 'judicial: proposta condicional (art. 895) não é parcelamento do vendedor');
assert.equal(pagamentoZuk('Lance mínimo R$ 100.000,00 sem bloco de pagamento'), null);
assert.equal(pagamentoZuk(), null);
console.log('zuk-detalhe: ok');
