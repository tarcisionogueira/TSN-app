// #355 (01/12): edital com VÁRIOS bens na "Descrição completa" (Prosperar, lotes 305 e 306 do mesmo processo). O resumo do
// lote manda em cidade, área e matrícula; lido pelo edital inteiro, a fazenda saía com a área do outro bem, o lote urbano com
// a matrícula da fazenda e os dois na cidade do fórum (LOCAL).
import assert from 'node:assert/strict';
import { parseDetalhe, ehEditalMultiBens, itemDoEdital } from '../lib/leiloar-parse.mjs';

const EDITAL = 'TRIBUNAL DE JUSTIÇA DO ESTADO DO TOCANTINS Juízo da 1ª Vara Cível de Porto Nacional. EDITAL DE LEILÃO. '
  + 'DESCRIÇÃO DOS BENS: 1 - Uma gleba de terras rurais, com área de 140,3600 hectares, denominada Fazenda Assunção II, '
  + 'situada no município de Peixe/TO, objeto da Matrícula nº 6800 . AVALIAÇÃO: R$ 5.220.000,00. '
  + '2 - Um imóvel urbano, constituído pelo Lote nº 03, da Quadra nº 30, na cidade de Alvorada/TO, com área total de '
  + '453,13 m², medindo 15,00 metros de frente. Objeto da Matrícula nº 3529 . AVALIAÇÃO: R$ 180.000,00. DATA DO LEILÃO: 17/12/2026.';
const pagina = (curta, aval, min) => `<h6 class="text-center mb-3"><strong>Leilão judicial</strong></h6>
<b>LOCAL: </b>PORTO NACIONAL-TO
<b>Encerramento da 1ª praça</b><p> 17/12/2026 às 09:30:00</p><b>Encerramento da 2ª praça</b><p> 17/12/2026 às 11:30:00</p>
<p class="mb-0 destaque"><b>Avaliação: </b>R$ ${aval}</p><p class="mb-0 destaque"><b>Lance Mínimo: </b>R$ ${min}</p>
<h6>Descrição do bem:</h6><p>${curta}</p>
<h6>DESCRIÇÃO COMPLETA</h6><p>${EDITAL}</p><footer></footer>`;
const agora = new Date('2026-12-01T12:00:00-03:00');

const fazenda = parseDetalhe(pagina('Imóvel rural denominado Fazenda Assunção II, localizado no município de Peixe/TO, com área total de 140,36 hectares, registrado sob a Matrícula nº 6.800.', '5.220.000,00', '2.610.000,00'),
  'https://prosperarleiloes.com.br/externo/lote/305/leilao-fazenda-assuncao-ii', { agora });
assert.equal(fazenda.cidade, 'Peixe'); assert.equal(fazenda.estado, 'TO');
assert.equal(fazenda.area_m2, 1403600);
assert.equal(fazenda.numero_matricula, '6.800');

// Resumo sem matrícula: vem do item do edital com a MESMA área (o 2º), nunca do 1º.
const urbano = parseDetalhe(pagina('Imóvel urbano localizado no Loteamento Jorge Figueiras, Lote 03, Quadra 30, em Alvorada/TO, com área total de 453,13 m².', '180.000,00', '90.000,00'),
  'https://prosperarleiloes.com.br/externo/lote/306/leilao-imovel-urbano', { agora });
assert.equal(urbano.cidade, 'Alvorada'); assert.equal(urbano.estado, 'TO');
assert.equal(urbano.area_m2, 453.13);
assert.equal(urbano.numero_matricula, '3529');

assert.equal(ehEditalMultiBens(EDITAL), true);
assert.equal(ehEditalMultiBens('DESCRIÇÃO DOS BENS: 1 - Um apartamento com 2 quartos, área de 80,00 m².'), false);
assert.equal(itemDoEdital(EDITAL, 'sem número nenhum'), null);   // sem âncora, não chuta item
console.log('ok — edital com vários bens: cidade, área e matrícula do PRÓPRIO lote');
