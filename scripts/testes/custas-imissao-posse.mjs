// 28/11 — devolutiva do advogado parceiro (caso Paula/Matheus, compra direta CEF, Feira de Santana): fora do leilão
// judicial, imóvel ocupado exige AÇÃO de imissão de posse; custas ≈ 1% do valor de aquisição (valor da causa).
import { calcularMetricasCenario, exigeAcaoImissao, calcularTetoLance } from '../../src/utils/calculos.js';
let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const p = JSON.stringify(a) === JSON.stringify(b); p ? ok++ : falhas++; if (!p) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };
const base = { valorMercado: 120000, itbiPercentual: 5, taxaLeiloeiroPercentual: 0, honorariosPercentual: 10, prazoVendaMeses: 12 };
const V = 63714.85;
const r = (extra) => Math.round(calcularMetricasCenario({ ...base, ...extra }, V, true).custasImissao * 100) / 100;
eq('caso real: venda direta CEF sem info de ocupação → 1%', r({ origem: 'venda_direta', ocupacao: '' }), 637.15);
eq('extrajudicial ocupado → 1%', r({ origem: 'extrajudicial', ocupacao: 'Ocupado' }), 637.15);
eq('venda online → 1%', r({ origem: 'venda_online' }), 637.15);
eq('anúncio diz desocupado → 0', r({ origem: 'extrajudicial', ocupacao: 'Desocupado' }), 0);
eq('judicial → 0 (posse no próprio processo)', r({ origem: 'judicial', ocupacao: 'Ocupado' }), 0);
eq('sem modalidade → 0 (não inventa)', r({}), 0);
eq('override manual 2%', r({ origem: 'extrajudicial', custasImissaoPercentual: 2 }), 1274.3);
eq('override manual 0 desliga', r({ origem: 'extrajudicial', custasImissaoPercentual: 0 }), 0);
const com = calcularMetricasCenario({ ...base, origem: 'extrajudicial' }, V, true), sem = calcularMetricasCenario({ ...base, origem: 'judicial' }, V, true);
eq('entra no capital mobilizado', Math.round((com.capitalMobilizado - sem.capitalMobilizado) * 100) / 100, 637.15);
eq('financiado também soma', Math.round(calcularMetricasCenario({ ...base, origem: 'extrajudicial', sinalPercentual: 5, prazoMeses: 360, cetAnual: 12 }, V, false).custasImissao * 100) / 100, 637.15);
eq('teto de lance cai quando há custas', calcularTetoLance({ ...base, origem: 'extrajudicial' }, true, 30, 120000) < calcularTetoLance({ ...base, origem: 'judicial' }, true, 30, 120000), true);
eq('exigeAcaoImissao lê modalidade também', exigeAcaoImissao({ modalidade: 'venda_direta' }), true);
console.log(`custas-imissao-posse: ${ok} ok, ${falhas} falha(s)`);
if (falhas) process.exit(1);
