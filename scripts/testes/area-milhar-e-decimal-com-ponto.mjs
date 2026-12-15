// 01/10 — "Terreno de 1.201.00m²" (APICE): milhar E decimal com ponto gravava 201 (a leitura solta
// começava no meio do número). Invariante area_truncada_no_milhar acusou.
import { extrairAreaM2, numeroArea } from '../../api/_texto-imovel.js';
const casos = [
  ['Terreno de 1.201.00m²', 1201], ['área de 2.345.50 m²', 2345.5], ['Casa de 480,00m² em Terreno de 1.201.00m²', 480],
  ['58.255m²', 58255], ['1.234,56 m²', 1234.56], ['Área Terreno: 260.00 m²', 260], ['área total 300 m²', 300],
  // 15/12 — 5+ casas decimais (MULLERLEIL 8841): a leitura recomeçava depois da vírgula e gravava 47.734 m².
  ['com a área real total de 105,47734m2, sendo 18,73734m2 de área real de uso comum e 86,74000m2 de área real privativa', 86.74],
  ['área privativa de 46,700806 m² e comum de 6,019773 m²', 46.700806], ['área total de 60,3453505116 m²', 60.3453505116],
  ['área de 13,050000 m2', 13.05],
  // Formas reais que a 1ª versão do conserto piorava (medidas em seco no acervo): a privativa vence a comum e a total.
  ['O imóvel possui 73,46m² área útil, 41,52884m² área comum e 114,98884m² área total. Área útil: 73,46m²', 73.46],
  ['APARTAMENTO COM 199,41 M² PRIVATIVOS E BOX COM 14,92 M² PRIVATIVOS, com a área real privativa de 14,92m²', 199.41],
  ['área privativa coberta padrão (apartamento) de 44,10m²; área real total de 68,59m²', 44.1],
  ['com a área útil, de 51,9225m²., área comum de 13,2968m²., área construída de 65,2193m²', 51.9225], ['Área do terreno; 79,20m² - Área útil; 87,00m²', 87],
  ['Área(s): 303, 01 m² de área construída, 303,01 m² de área privativa, 119,57 m² de área comum', 303.01],
  ['áreas: privativa de 38,2918m2, área total de 43,77567m2', 38.2918],
  ['área privativa coberta edificada de 63,718m², área real total de 96,859m²', 63.718],
];
let falhas = 0;
for (const [t, esperado] of casos) { const v = extrairAreaM2(t); if (v !== esperado) { falhas++; console.error('FALHOU', JSON.stringify(t), '→', v, 'esperado', esperado); } }
// 28/10 (#375): `numeroArea` é a regra que os leitores de área dos coletores passaram a usar. Antes, "195.66" (SUPERBID)
// virava 19.566 — o leitor de R$ apagava todo ponto.
const numeros = [['195.66', 195.66], ['216.0', 216], ['52.49', 52.49], ['1.302', 1302], ['21.404', 21404], ['1.302,50', 1302.5],
  ['47,835', 47.835], ['1.201.00', 1201], ['33.434.00', 33434], ['300', 300], ['', 0], ['abc', 0]];
for (const [s, esperado] of numeros) { const v = numeroArea(s); if (v !== esperado) { falhas++; console.error('FALHOU numeroArea', JSON.stringify(s), '→', v, 'esperado', esperado); } }
if (falhas) process.exit(1);
console.log(`✓ área com milhar e decimal com ponto: ${casos.length} casos + numeroArea ${numeros.length}`);
