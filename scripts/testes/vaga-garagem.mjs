// Regra acervo.vaga_garagem (dono, 05/10): sai o lote que É vaga/box; unidade COM vaga fica. Títulos REAIS do
// acervo. Espelho SQL: vaga_garagem_barrada() — a paridade foi medida em 431/431 lotes reais no dia da regra.
import assert from 'node:assert/strict';
import { ehVagaGaragem, checarQualidade } from '../lib/scraper-core.mjs';

const sai = [
  'Vaga de Garagem 18 m² (Edifício Jardim Etoile) - Aclimação - São Paulo - SP',
  'Box 32 c/ 12,48 m² - R. Tomé de Souza - 355 - B. Pátria Nova',
  'Vagas de garagem em Ponte Nova/MG',
  'Oportunidade: Garagem 15m² em Leilão - Presidente Prudente/SP',
  '03 Vagas de Garagem EDIFICIO COSTA DEL SOL na Rua Tijuco Preto, bairro Tatuapé, São Paulo/SP',
  'UMA VAGA DE GARAGEM NO RESIDENCIAL PARQUE DOS PÁSSAROS EM ARAXÁ/MG',
  'SP - São Vicente - Itararé | Box de garagem - 18 m²',
  'BOX Nº 07 e 08, do edificio situado na Rua Moema, 360, bairro Chacara das Pedras, Porto Alegre/RS',  // "Chácara" é bairro
  'Vaga Dupla nº 214/247 c/ 25,00m² - Guarulhos/SP',
];
for (const titulo of sai) assert.equal(ehVagaGaragem({ titulo, descricao: '' }), true, `devia sair: ${titulo}`);

const fica = [
  ['APARTAMENTO DE 383,418M² E 6 VAGAS DE GARAGEM NO CONDOMÍNIO CASTELBIANCO EM HIGIENÓPOLIS/SP', ''],
  ['Apto 204 - 43,07 m² - Vg de garagem - Três Lagoas/MS', ''],
  ['Direitos sobre Sala Comercial 64 m² e Box 12 m² (Unid. 19 do Edifício Paladium)', ''],
  ['Cobertura 61 c/ 242,98m² - Box c/ 24m² - Centro', ''],
  ['Conjunto com 130,15m² e Box de estac. - Auxiliadora', ''],
  ['Com Vagas em Curitiba/PR - Lote 1', 'Com Vagas em Curitiba/PR · avaliação R$ 2.017.927,86'],
  // SUBLIME: título começa pelos atributos — área e descrição provam que é apartamento
  ['2 Vagas | Área privativa 166m² | Área total 281m² - Cubatão/SP', 'APARTAMENTO DUPLEX SOB N° 82, localizado no 8º andar'],
  ['Vaga | 90m² útil - São Paulo/SP', 'MATRÍCULA: DIREITOS AQUISITIVOS SOBRE O APARTAMENTO Nº 44, localizado no 4º andar'],
];
for (const [titulo, descricao] of fica) assert.equal(ehVagaGaragem({ titulo, descricao }), false, `devia ficar: ${titulo}`);

// No funil do coletor: descarte permanente com motivo próprio (o runner tira do ar o já gravado).
const q = checarQualidade({ titulo: 'Box nº 202 - 12,00m² - Centro Histórico', valor_minimo: 30000, modalidade: 'judicial' }, { estrito: false });
assert.deepEqual([q.descartar, q.faltando], [true, ['vaga_garagem']]);
// 24/10 (dono reforçou o descarte de vagas): títulos REAIS que escapavam — estacionamento e vaga com área total > 45 m².
assert.equal(ehVagaGaragem({ titulo: 'Vaga de Garagem,52,90m², Edifício Flávia Regina, Moema, São Paulo/SP', descricao: '' }), true);
assert.equal(ehVagaGaragem({ titulo: 'Estacionamento nº49 c/ 13,21m² - Av, Baltazar de Oliveira', descricao: '' }), true);
assert.equal(ehVagaGaragem({ titulo: 'GARAGEM/DEPÓSITO (6.500M²) - TRÊS CORAÇÕES/MG (17556)', descricao: '' }), false, 'galpão grande fica');
assert.equal(ehVagaGaragem({ titulo: 'BOX de LOJA nº 28 do Edif. Central Comercial Jabaquara, A.U 18,75m²', descricao: '' }), false, 'box de loja fica');
console.log('vaga-garagem: todos os casos passaram');
// 24/10 (dono): "FRAÇÃO DE TERRAS" no RS é a gleba inteira, não "nem imóvel nem veículo"; "TERRRENO" é terreno.
import { ehForaDoAcervo, ehFracaoIdeal } from '../lib/scraper-core.mjs';
for (const titulo of ['FRAÇÃO DE TERRAS COM 2,5 HA NO INTERIOR DE CANDELÁRIA', 'FRAÇÃO DE TERRAS', 'TERRRENO URBANO NO CENTRO']) {
  assert.equal(ehForaDoAcervo({ titulo, descricao: '' }), false, `devia ser imóvel: ${titulo}`);
}
assert.equal(ehFracaoIdeal({ titulo: 'FRAÇÃO DE TERRAS', descricao: '' }), false, 'fração de terras não é fração ideal');
assert.equal(ehFracaoIdeal({ titulo: 'FRAÇÃO IDEAL DE 50% DE TERRAS', descricao: '' }), true, 'fração ideal segue barrada');
assert.equal(ehForaDoAcervo({ titulo: 'Lote de gado nelore', descricao: '' }), true, 'gado continua fora');
console.log('fracao-de-terras: todos os casos passaram');
// 28/10 (FRAZAO): a loja de onde a mercadoria voltou não faz do lote um imóvel; loja à venda continua imóvel.
assert.equal(ehForaDoAcervo({ titulo: 'APROX. 45 EQUIPAMENTOS RETORNADOS DAS LOJAS DE DIVERSAS MARCAS E MODELOS.', descricao: '' }), true, 'equipamentos devolvidos das lojas são fora');
assert.equal(ehForaDoAcervo({ titulo: 'Loja comercial no centro de Campinas', descricao: '' }), false, 'loja à venda segue imóvel');
console.log('loja-de-origem: todos os casos passaram');

// 01/11 (#322) — textos reais que escapavam.
import { ehVagaGaragem as vg322 } from '../lib/scraper-core.mjs';
assert.equal(vg322({ titulo: '(CANOAS/RS) DIREITOS E AÇÕES SOBRE O BOX N.º 239 DO CONDOMÍNIO AGORA CANOAS, C/ 12,00M², N', descricao: '(CANOAS/RS) DIREITOS E AÇÕES sobre o box n.º 239 do Condomínio AGORA Canoas, c/ 12,00m²' }), true, 'RAUPP 6597: box com (cidade/UF) e "direitos e ações sobre o"');
assert.equal(vg322({ titulo: 'Imovel', descricao: 'Descrição: BOX 02 do edifício “CRISA”, situado nesta cidade, na rua Daltro Filho, 601' }), true, 'ALEMAO 14685: título genérico, box na descrição');
assert.equal(vg322({ titulo: 'Imóvel', descricao: 'Descrição: Apartamento 302 com box de garagem nº 5, edifício X' }), false, 'título genérico com apartamento continua imóvel');
assert.equal(vg322({ titulo: '(PORTO ALEGRE/RS) APARTAMENTO 301 COM BOX', descricao: '' }), false, 'apartamento com box no título continua imóvel');
assert.equal(vg322({ titulo: 'Mat. 2.636', descricao: 'Casa de alvenaria com garagem para 2 carros' }), false, 'casa com garagem continua imóvel');
console.log('vaga #322: todos os casos passaram');
assert.equal(vg322({ titulo: 'Direito Real de Uso da Vaga de Garagem do Imóvel de Matrícula 53.669', descricao: '' }), true, 'PB Castro 3498 (24/12): direito real de uso da vaga');
assert.equal(vg322({ titulo: 'Direito Real de Uso do Terreno com 300 m²', descricao: '' }), false, 'direito real de uso de terreno continua imóvel');
