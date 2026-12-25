// Regra acervo.fracao_ideal (scripts/lib/scraper-core.mjs · espelho SQL fracao_ideal_barrada).
// Textos REAIS. Apartamento inteiro com a cláusula cartorial de condomínio NÃO pode ser barrado;
// venda de fatia (parte ideal, fração de terreno sem condomínio) SEMPRE barra.
import assert from 'node:assert/strict';
import { ehFracaoIdeal } from '../lib/scraper-core.mjs';

const passa = [
  // Sublime lote 3427 (27/09) — terreno ANTES da âncora (3ª ordem)
  'com uma área útil e privativa de 86,41 metros quadrados, uma área comum de 14,683 metros quadrados, perfazendo a área total de 101,093 metros quadrados, correspondendo no terreno uma fração ideal de 0,004130 ou 0,4130%; cabendo-lhe o direito ao uso exclusivo',
  // ordens já documentadas no código (28/08)
  'apartamento com área privativa de 60 m² e a fração ideal de 1,79088% no terreno e demais coisas comuns do condomínio',
  'unidade autônoma, fração ideal no terreno de 0,31413500%, área privativa 70 m²',
];
// Fração numérica só conta no TÍTULO (03/10): na descrição, "1/20 do terreno" é cota de condomínio.
assert.equal(ehFracaoIdeal({ titulo: 'Apartamento em Copacabana/RJ', descricao: 'com direito a uma vaga de garagem individual, e 1/20 do terreno, que mede na sua totalidade 15m' }), false, 'cota de terreno na descrição não barra');
assert.equal(ehFracaoIdeal({ titulo: 'Casa 3/4 dorm. em Salvador/BA', descricao: '' }), false, '"3/4" de quartos não é fração');
assert.equal(ehFracaoIdeal({ titulo: 'Leilão 12/10/2026 do imóvel em Itu', descricao: '' }), false, 'data não é fração');
for (const d of passa) assert.equal(ehFracaoIdeal({ titulo: 'Apartamento', descricao: d }), false, `não devia barrar: ${d.slice(0, 60)}`);

const barra = [
  { titulo: '50% de uma área em Vera Cruz', descricao: 'Parte ideal correspondente a 50% do imóvel' },
  { titulo: 'Terreno', descricao: 'venda da fração ideal de 25% do terreno rural' },
  { titulo: 'Fração ideal de apartamento', descricao: 'área privativa de 50 m²' },
  // 03/10 — títulos reais com a fração em número
  { titulo: '(2/9 do imóvel) Galpão, A.C. 749m², Centro, Itajobi/SP', descricao: '' },
  { titulo: '(2/9 do imóvel) Barracão Comercial, A.T. 1.020m²,  escritório, WC, Centro, Itajobi/SP', descricao: '' },
  { titulo: '1/6 do Prédio Coml c/ 380m² - Terreno 222,80m² -São Paulo/SP', descricao: '' },
  // 05/10 — DBS (Astavero): o conector "de um" não era aceito
  { titulo: '1/9 de Um Imóvel Urbano, Anita Garibaldi - SC', descricao: 'Fração de 1/9 de UM IMÓVEL URBANO, terreno registrado com área de 1.001,12m²' },
  { titulo: 'Imóvel', descricao: 'nua-propriedade do imóvel, área privativa 80 m², fração ideal de 2% no terreno' },
];
for (const im of barra) assert.equal(ehFracaoIdeal(im), true, `devia barrar: ${im.titulo}`);

// 08/10 — descrições COMPLETAS da ZUK/MEGA (textos reais). Unidades inteiras que a v3 barrava:
const passaV4 = [
  { titulo: 'Casa 236 m² - Centro - Ituiutaba - MG', descricao: 'Casa. Matrícula nº 14.224. Vendedor: Santiago Fundo de Investimento em Direitos Creditórios.' },
  { titulo: 'Apartamento 181 m²', descricao: 'Área de uso comum 241,39m²; Área total construída 545,87m²; Fração ideal 8,2881%. Matr. 197.667' },
  { titulo: 'Apartamento 58 m² (02 vagas)', descricao: 'vagas de garagem nº 93 e 93 A e respectivas frações ideais do terreno, situado à Rua Parambú' },
  { titulo: 'Imóvel Comercial 68 m² (Loja e Sobreloja 06)', descricao: 'área real global, ocupando 1,98% de fração ideal do terreno, loja' },
  { titulo: 'Casa 565 m²', descricao: 'CASA. constr. 485,25m², fração ideal 10/660 do domínio útil do respectivo terreno. Matr. 27.385' },
  { titulo: 'Casa 96 m² - Brotas', descricao: 'Área terreno: 60,00m² (fração ideal); Área construída/privativa: 96,00m².' },
  { titulo: 'Apartamento 62 m²', descricao: 'Área construída privativa (matrícula): 49,00m²; Fração ideal (matrícula): 27,5%;' },
  { titulo: 'Apartamento em leilão - Rua Cel. Arthur Gomes', descricao: 'apartamento com área privativa de 98,67m² e cada vaga 3,50m², com as frações ideais de 44,39m², 1,53m² e 1,53m² do terreno próprio' },
  { titulo: 'Casa Duplex nº 840 c/ 95,58m²', descricao: 'Casa Duplex nº 840, c/ fração ideal de 50,00%, entrada independente, c/ área construída de 95,58m²' },
];
for (const im of passaV4) assert.equal(ehFracaoIdeal(im), false, `não devia barrar (v4): ${im.titulo}`);
// …e as fatias reais do mesmo dia continuam barradas, com número e tudo:
const barraV4 = [
  { titulo: 'Fazenda Marques — São Sebastião', descricao: 'Bem(ns): JB0007833 [Fração ideal de 33,33% sobre] imóvel rural área total de 13,33,36 ha' },
  { titulo: 'Rua João Laurente, 57', descricao: '[Fração ideal de 1/3 sobre] casa com 3 quartos no Vila Cruzeiro do Sul' },
  { titulo: 'Imóvel', descricao: 'venda das frações ideais de 50% do imóvel, área construída 120m²' },
  { titulo: 'Avenida Antônio Araújo, 852', descricao: 'correspondente a 48,33% da cota ideal da construção e 83,48% da fração ideal do terreno' },
  { titulo: 'Casa em leilão - Rua Acácio Vieira de Camargo, 425', descricao: 'Parte Ideal (50%) - Casa, situada à Rua Acacio Vieira de Camargo, Condomínio Residencial' },
  { titulo: 'Apartamento 67 m² e 02 Vagas', descricao: 'fração ideal de terreno de 1,1759%. Consta na Av.06 a penhora exequenda da parte ideal (50%) do imóvel' },
];
for (const im of barraV4) assert.equal(ehFracaoIdeal(im), true, `devia barrar (v4): ${im.titulo}`);

console.log('fracao-ideal: todos os casos passaram');

// 24/10 — porcentagem do bem no TÍTULO (decisão do dono). Títulos reais do acervo ativo:
for (const t of ['20% do imóvel com 300 m² - São Lucas - Belo Horizonte', '50% de Um Apartamento - Vila Prudente - Sp',
  'COTA PARTE DE 5% DA CASA GEMINADA "CONDOMÍNIO RESIDENCIAL VISTA BELA', 'DIREITOS de 37,499% do TERRENO com 4,196 alqueires',
  'LOTE 001: 10% (DEZ POR CENTO) DO TERRENO E CONSTRUÇÕES DO IMOVEL', '50% DO IMÓVEL RURAL MEDINDO 26.210,945M²'])
  assert.equal(ehFracaoIdeal({ titulo: t, descricao: '' }), true, `devia barrar: ${t}`);
for (const t of ['100% do imóvel residencial, 143m²', 'Casa com 50% de desconto - Centro', 'Apartamento 2 dorm. 30% abaixo da avaliação'])
  assert.equal(ehFracaoIdeal({ titulo: t, descricao: '' }), false, `não devia barrar: ${t}`);
assert.equal(ehFracaoIdeal({ titulo: 'Casa em Ituiutaba', descricao: 'reservada a meação de 50% do imóvel ao cônjuge' }), false, 'na descrição não barra');
console.log('ok — porcentagem do bem no título');

// 28/10 — v5: "parte ideal de N m² nas áreas comuns/terreno" é cláusula de condomínio (ALLIANCE 470, apartamento inteiro).
assert.equal(ehFracaoIdeal({ titulo: 'Apartamento - São Vicente - Rua Benedito Calixto, 21', descricao: 'correspondendo a este apartamento a fração ideal de 0,0211, significando medir esta unidade autônoma aproximadamente 106, 00m², correspondendo-lhe uma parte ideal de 23,525m², nas áreas de uso comum, inalienáveis e indivisíveis e no terreno sobre o qual se acha construído o edifício.' }), false, 'v5: parte ideal em m² nas áreas comuns não barra');
// …mas parte ideal em %, fração ou hectare continua barrada (textos reais dos 80 barrados medidos em 28/10):
for (const d of ['Parte ideal de 50% do lote urbano nº 23-B, com área total de 168,00m², sem benfeitorias.', 'Parte Ideal de 3,33% sobre Terreno 400 m² - Jardim Pérola - Birigui - SP',
  'Parte ideal de 3,19has - Goiatuba/GO', 'Parte ideal de 50% de Terreno c/ 6.589,03m² - Serra/ES'])
  assert.equal(ehFracaoIdeal({ titulo: 'Imóvel', descricao: d }), true, `v5: devia barrar: ${d}`);
console.log('ok — v5 (parte ideal em m²)');


// 30/10 — sala comercial "do edifício … e sua correspondente fração ideal de N/M do respectivo terreno" é a unidade
// inteira (PAULOBOTELHO 15930, Av. Presidente Vargas, 590). Sem "sala … edifício" no contexto de unidade, saía como fatia.
assert.equal(ehFracaoIdeal({ titulo: 'Avenida Presidente Vargas, 590 - Rio de Janeiro/RJ', descricao: 'Sala 201 do edifício situado na Avenida Presidente Vargas, 590 e sua correspondente fração ideal de 36/15.460 do respectivo terreno, com demais medidas e confrontações constantes na matrícula sob o n.º 15.201' }), false, 'sala do edifício com fração do terreno não barra');
assert.equal(ehFracaoIdeal({ titulo: '50% da sala 201', descricao: '50% da Sala 201 do edifício X e sua fração ideal do terreno' }), true, 'porcentagem da sala no título continua barrando');
assert.equal(ehFracaoIdeal({ titulo: 'Sala', descricao: 'fração ideal de 1/3 sobre o imóvel sala 201 do edifício X' }), true, 'fração SOBRE o imóvel continua barrando');
console.log('ok — sala comercial do edifício');

// 01/11 (#398) — "fração ideal EQUIVALENTE A N% do todo" é a cláusula de condomínio (textos reais: VIP 22321, SODRE 2779089).
for (const d of ['tendo cada uma dessas unidades autônomas uma área útil de 50,90m², área comum de 44,342m², no total de 95,242m², pertencendo-lhes tanto no terreno como nas demais partes de uso comum, uma fração ideal equivalente a 2,55% ou 15,272m² do todo.',
  'área comum de 30,2400 m², área total construída de 91,2800 m², área total real de 102,9360 m², pertencendo-lhe tanto no terreno como nas demais coisas e uso comum, uma fração ideal equivalente a 3,0046% do todo, cabendo-lhe'])
  assert.equal(ehFracaoIdeal({ titulo: 'Apartamento com 50,90m²', descricao: d }), false, `#398: não devia barrar: ${d.slice(0, 50)}`);
assert.equal(ehFracaoIdeal({ titulo: 'Terreno', descricao: 'fração ideal equivalente a 50% do imóvel rural' }), true, '#398: fatia sem contexto de condomínio continua barrando');
console.log('ok — #398 fração ideal equivalente a');

// 05/12 — formas de porcentagem no título que escapavam (títulos REAIS, todos ativos no acervo até hoje).
for (const t of ['50% sobre Chácara c/ aprox. 3,5 ha - Distrito de Palmas', '66% - Fazenda c/ 331 hectares - Governador Valadares/MG',
  '7,12% - Sítio c/ 45,22,00 ha - Formiga/MG', 'João Monlevade/MG - 2,2727% - Imóveis Coml./Residencial c/ 858,73m²',
  '(50%) Imóvel Rural', '1/4 (25%) Imóvel com A.T. 544m²,A.C. 193m², Ilha da Figueira, Guaramirim/SC', '(5%) Barracão, A.T. 2.065m², Potirendaba/SP',
  '25% de uma unidade autônoma, com endereço na Rua Calimério Guimarães', '50% de m terreno urbano constituido pelos lotes n 19',
  '50% dos Direitos - Chácara 41,61ha - Santana do Araguaia/PA', 'FRAÇÃO DE 5% pertencente ao executado de UM LOTE DE TERRAS de 6,6720 hectares',
  'Fazenda (penhora de 50%) - Bairro Guaru, Monteiro Lobato/SP', '6,25% PERTECENTE AO EXECUTADO IMÓVEL MAT. 6.534',
  'APROX. 50.090 M2 DE ÁREA NA ZONA SUL. REPRESENTA 11,53% DO TODO', '[4.489] PARTE DE UMA GLEBA DE TERRAS DE 10.000 M² EM FAXINALZINHO/RS',
  'Direitos do bem de 7.14% - Imóvel em Jandaia do Sul/PR', '50% DA ÁREA DE TERRAS E 50% DAS BENFEITORIAS DE UM TERRENO URBANO'])
  assert.equal(ehFracaoIdeal({ titulo: t, descricao: '' }), true, `devia barrar: ${t}`);
for (const t of ['Casa com 200m² e 2 Vagas em Barretos/SP | Jardim Anastácio | Sinal de 30% e Saldo em até 240x pelo Banco Inter',
  'Apartamento 100% reformado em Santos/SP', 'Casa - 3 quartos - 120m² - Desconto de 45%', 'Terreno 360m² - Centro - Itu/SP',
  'Imóvel com parte dos fundos em APP'])
  assert.equal(ehFracaoIdeal({ titulo: t, descricao: '' }), false, `não devia barrar: ${t}`);
console.log('ok — porcentagem do bem: formas novas (05/12)');

// 25/12 — "N% da totalidade do imóvel" abrindo a frase da DESCRIÇÃO é a fatia à venda (INNOVALEILOES 113981).
for (const d of ['Leilão de 430 hectares em Palmeirópolis-TO. 30% da Totalidade do Imóvel Rural constante da Matrícula 2.959',
  '30% da totalidade do imóvel rural constante da matrícula 10'])
  assert.equal(ehFracaoIdeal({ titulo: 'Imóvel Rural - Palmeirópolis/TO', descricao: d }), true, `devia barrar: ${d}`);
for (const d of ['a floresta ou forma de vegetação existente com a área de 30,00ha, relativos a 20% da totalidade do imóvel objeto da matrícula fica gravada',
  'No imóvel existe uma reserva legal de 20% da totalidade da área.', 'PORÇÃO FISICAMENTE INDIVIDUALIZADA CORRESPONDENTE A 50% DA TOTALIDADE REGISTRAL do imóvel',
  '100% da totalidade do imóvel rural constante da matrícula 10'])
  assert.equal(ehFracaoIdeal({ titulo: 'Imóvel Rural', descricao: d }), false, `não devia barrar: ${d}`);
console.log('ok — porcentagem da totalidade do imóvel (25/12)');
