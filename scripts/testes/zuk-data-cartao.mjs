/** npm run testar:zuk-data-cartao — data do leilão no cartão de veículo da ZUK (formatos vistos em 24/12). */
import { dataCartaoZuk } from '../lib/zuk-data-cartao.mjs';
let falhas = 0;
const eq = (a, b, m) => { if (a === b) console.log(`  ✓ ${m}`); else { falhas++; console.log(`  ✗ ${m}: ${a} ≠ ${b}`); } };
eq(dataCartaoZuk('1º leilão R$ 31.991,81 07/12/2026 às 15:20 2º leilão R$ 19.237,314021/01/2027 às 15:20'), '2027-01-21T18:20:00.000Z', 'desconto colado → última praça');
eq(dataCartaoZuk('Valor R$ 3.822,19 50 27/01/2027 às 11:43'), '2027-01-27T14:43:00.000Z', 'praça única');
eq(dataCartaoZuk('Fiat Uno 2010/2011 R$ 5.000,00'), null, 'sem data → null');
eq(dataCartaoZuk('publicado em 07/12/2026'), null, 'data sem hora não é praça');
eq(dataCartaoZuk(null), null, 'nulo');
console.log(falhas ? `\n✗ ${falhas} falha(s)\n` : '\n✓ todos os casos passaram\n');
process.exit(falhas ? 1 : 0);
