// Relação de imóveis do edital da CAIXA (23/12): formato real do texto do PDF, dados fictícios.
import { itensDoEditalCaixa, itemDoLote } from '../lib/edital-caixa-itens.mjs';
import { aplicarItemDoEdital } from '../lib/motor/fontes/nakakogue.mjs';
let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const p = JSON.stringify(a) === JSON.stringify(b); p ? ok++ : falhas++; if (!p) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

const PDF = `ANEXO
1 Item de outra lista
ESTADO: SP
CIDADE: CIDADE A
1 RUA EXEMPLO N.
215, LT 28
2 QD I
CENTRO
CASA, 90,89 M2 DE
ÁREA TOTAL, 80,5 M2 DE ÁREA PRIVATIVA, 2 QTS. IPTU:
0005.01
MATRÍCULA: 22814
OFÍCIO: 01.
8444434016366 197.318,45 186.616,54 190.000,00
CIDADE: CIDADE B
2 AV MODELO N. 10 APARTAM
ENTO, 74,25 M2
DE ÁREA
8787712150637 243.000,00 165.618,80 243.000,00

-- 113 of 171 --

Edital de Leilão Público de Venda de Imóveis – decorrentes da Alienação
Fiduciária em garantia – Lei nº 9.514/97
19.570 v058 micro 114
TOTAL. MATRÍCUL
A: 54295
OFÍCIO:
03.
3 RUA FINAL N. 1 CASA, 50 M2 DE ÁREA TOTAL. MATRÍCULA: 777 OFÍCIO: 02.
8787712150638 1.000,00 900,00 1.000,00
4 - CONDIÇÕES GERAIS`;
const itens = itensDoEditalCaixa(PDF);
eq('3 itens; "2 QD I" no meio do endereço não vira item', [...itens.keys()], [1, 2, 3]);
eq('item 1: texto, matrícula e área privativa', [itens.get(1).texto.startsWith('RUA EXEMPLO N. 215, LT 28 2 QD I CENTRO CASA'), itens.get(1).matricula, itens.get(1).area_m2], [true, '22814', 80.5]);
eq('item 2: atravessa a página, cola palavra partida, sem cabeçalho nem valores', itens.get(2).texto, 'AV MODELO N. 10 APARTAMENTO, 74,25 M2 DE ÁREA TOTAL. MATRÍCULA: 54295 OFÍCIO: 03');
eq('matrícula diferente → não aplica', itemDoLote(itens, '001', '99999'), null);
const row = { url_lote: 'https://s/detalhe-lote/9/002/', descricao: 'Lote 002 - Matrícula: 54295.', numero_matricula: '54295', area_m2: 0 };
eq('aplica uma vez só', [aplicarItemDoEdital(row, itens), aplicarItemDoEdital(row, itens), row.area_m2, row.descricao.startsWith('Lote 002')], [true, false, 74.25, true]);
eq('PDF sem a relação → vazio', itensDoEditalCaixa('EDITAL JUDICIAL\n1 vaga de garagem\nMATRÍCULA: 1').size, 0);

console.log(falhas ? `\n${falhas} falha(s), ${ok} ok` : `✓ ${ok}/${ok} asserções`);
if (falhas) process.exit(1);
