// 28/11 — devolutiva do advogado parceiro (caso Paula/Matheus, compra direta CEF, Feira de Santana/BA): fora do leilão
// judicial, imóvel ocupado exige AÇÃO de imissão de posse; custas iniciais pela TABELA DO TRIBUNAL do estado.
// Gabarito real: guia DAJE TJBA (ato 32136), causa R$ 63.714,85 → R$ 4.393,16. Os demais casos são as contas das
// próprias tabelas oficiais 2026 (custasTribunal.js), feitas à mão a partir do trecho citado.
import { calcularMetricasCenario, exigeAcaoImissao, calcularTetoLance } from '../../src/utils/calculos.js';
import { custasIniciaisImissao, CUSTAS_INICIAIS_UF } from '../../src/utils/custasTribunal.js';
let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const p = JSON.stringify(a) === JSON.stringify(b); p ? ok++ : falhas++; if (!p) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };
const base = { valorMercado: 120000, itbiPercentual: 5, taxaLeiloeiroPercentual: 0, honorariosPercentual: 10, prazoVendaMeses: 12, estado: 'BA' };
const V = 63714.85;
const r = (extra) => Math.round(calcularMetricasCenario({ ...base, ...extra }, V, true).custasImissao * 100) / 100;
const c = (uf, v = V) => custasIniciaisImissao(uf, v, 2026).entrada; // só as custas de ENTRADA (os atos do oficial têm teste próprio)

// gabarito real
eq('BA guia DAJE real (entrada)', c('BA'), 4393.16);
// tabelas oficiais, causa 63.714,85 e 300.000
const casos = {
  BA: [4393.16, 13558.50], CE: [5639.76, 8087.23], MA: [1992.73, 9081.28], PE: [1274.30, 6000], PR: [1490.62, 3347.33],
  SP: [991.47, 4535.75], RJ: [2995.31, 10083.86], GO: [3584.78, 11354.80], RS: [1592.87, 7500], MG: [1100.08, 3149.71],
  RO: [1274.30, 6000], ES: [1592.87, 7500], AC: [1911.45, 9000], RR: [1274.30, 6000], AL: [4705.87, 14578.93],
  TO: [1592.87, 10500], PI: [4491.07, 11145.86],
  SE: [2715.64, 7737.87], MT: [1911.45, 9000], DF: [733.61, 733.61], SC: [1784.02, 7080.89],
  AP: [3760.48, 14701.50], PB: [4680.72, 21262.50], RN: [738.18, 2624.97],
  AM: [4494.30, 13025.58], MS: [5633, 6196.30],
  // PA (29/11, tabela TJPA 2026 "TOTAL com mandado"): faixa 8 → 637,15 + 2.054,42; faixa 11 → 3.000 + 3.887,66
  PA: [2691.57, 6887.66],
};
for (const [uf, [a, b]] of Object.entries(casos)) { eq(`${uf} 63.714,85`, c(uf), a); eq(`${uf} 300.000`, c(uf, 300000), b); }
eq('toda UF cadastrada tem caso de teste', Object.keys(CUSTAS_INICIAIS_UF).filter((u) => !casos[u]), []);
// cobertura: toda UF devolve valor positivo e finito em QUALQUER valor de causa (faixas sem buraco, última aberta)
const furos = [];
for (const uf of Object.keys(CUSTAS_INICIAIS_UF)) for (let v = 100; v <= 20e6; v *= 1.37) { const x = c(uf, v); if (!(x > 0) || !Number.isFinite(x)) furos.push(`${uf}@${Math.round(v)}`); }
eq('nenhum valor de causa sem custa calculada', furos, []);
// atos do oficial (citação + mandado de imissão), somados à entrada
const at = (uf, v = V) => custasIniciaisImissao(uf, v, 2026).atos;
eq('BA atos 158,06 + 238,38', at('BA'), 396.44);
eq('BA total = guia + atos', custasIniciaisImissao('BA', V, 2026).valor, 4789.6);
eq('MA atos 1% + diligência', at('MA'), 712.01);
eq('MA atos no teto', at('MA', 300000), 1315.33);
eq('DF atos 24,30 + teto 110,19', at('DF'), 134.49);
eq('PE sem custa de oficial', [at('PE'), custasIniciaisImissao('PE', V, 2026).atosOrigem], [0, 'tabela']);
eq('UF sem atos cadastrados avisa', custasIniciaisImissao('GO', V, 2026).atosOrigem, 'sem_tabela');
eq('PA atos citação 80,03 + imissão urbana 533,50', at('PA'), 613.53);
eq('RS atos 2 conduções de 3 URC (59,70)', at('RS'), 358.2);
// RS piso/teto com a URC de nov/2026: 5 URC = 298,50 e 1.000 URC = 59.700
eq('RS piso 5 URC', c('RS', 5000), 298.5);
eq('RS teto 1.000 URC', c('RS', 3000000), 59700);
// ES teto 20.000 VRTE (Lei 12.861/2026) = 98.766,00
eq('ES teto 20.000 VRTE', c('ES', 5000000), 98766);
eq('BA no cálculo da projeção soma tudo', r({ origem: 'venda_direta', ocupacao: '' }), 4789.6);
eq('RO: metade diferida', custasIniciaisImissao('RO', V, 2026).diferido, 637.15);
eq('ano antigo vira desatualizada', custasIniciaisImissao('BA', V, 2027).desatualizada, true);

// UF sem tabela: NÃO estima (o 1% é taxa de ocupação, não custa)
const semTab = calcularMetricasCenario({ ...base, estado: 'XX', origem: 'extrajudicial' }, V, true);
eq('UF sem tabela → 0, origem sem_tabela', [semTab.custasImissao, semTab.custasImissaoOrigem], [0, 'sem_tabela']);

// quando se aplica
eq('extrajudicial ocupado', r({ origem: 'extrajudicial', ocupacao: 'Ocupado' }), 4789.6);
eq('venda online', r({ origem: 'venda_online' }), 4789.6);
eq('anúncio diz desocupado → 0', r({ origem: 'extrajudicial', ocupacao: 'Desocupado' }), 0);
eq('judicial → 0 (posse no próprio processo)', r({ origem: 'judicial', ocupacao: 'Ocupado' }), 0);
eq('sem modalidade → 0 (não inventa)', r({}), 0);
eq('override manual 2%', r({ origem: 'extrajudicial', custasImissaoPercentual: 2 }), 1274.3);
eq('override manual 0 desliga', r({ origem: 'extrajudicial', custasImissaoPercentual: 0 }), 0);
const com = calcularMetricasCenario({ ...base, origem: 'extrajudicial' }, V, true), sem = calcularMetricasCenario({ ...base, origem: 'judicial' }, V, true);
eq('entra no capital mobilizado', Math.round((com.capitalMobilizado - sem.capitalMobilizado) * 100) / 100, 4789.6);
eq('financiado também soma', Math.round(calcularMetricasCenario({ ...base, origem: 'extrajudicial', sinalPercentual: 5, prazoMeses: 360, cetAnual: 12 }, V, false).custasImissao * 100) / 100, 4789.6);
eq('teto de lance cai quando há custas', calcularTetoLance({ ...base, origem: 'extrajudicial' }, true, 30, 120000) < calcularTetoLance({ ...base, origem: 'judicial' }, true, 30, 120000), true);
eq('exigeAcaoImissao lê modalidade também', exigeAcaoImissao({ modalidade: 'venda_direta' }), true);
console.log(`custas-imissao-posse: ${ok} ok, ${falhas} falha(s)`);
if (falhas) process.exit(1);
