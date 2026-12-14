// Front "/lotes" da Suporte com a lista no RSC (14/12) — fixture: Golden Lance, página 1 sem filtro (12 lotes de 111).
import fs from 'fs';
import { lotesDaPagina, loteAberto, cardDoLote, textoRsc } from '../lib/suporte-lotes-rsc.mjs';

let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const p = JSON.stringify(a) === JSON.stringify(b); p ? ok++ : falhas++; if (!p) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

const html = fs.readFileSync(new URL('./fixtures/suporte-lotes-rsc-goldenlance.html', import.meta.url), 'utf8');
const pg = lotesDaPagina(html);
eq('12 lotes na página', pg?.lots.length, 12);
// O total da paginação, não o da categoria Veículos (104) que aparece antes no payload.
eq('total/page/pages', [pg?.total, pg?.page, pg?.pages], [111, 1, 10]);
const c = cardDoLote(pg.lots[0]);
eq('card: id', c.id, '35744');
eq('card: href', c.href, '/lote/renault-clio-exp-1-0-16vh-2004-2004-preto-no-estado-que-se-encontra');
eq('card: valor = lance inicial', c.valor, 'R$ 5.000,00');
eq('card: foto', /^https:\/\/static\.suporteleiloes\.com\.br\/goldenlancecombr\//.test(c.foto), true);
eq('aberto', loteAberto(pg.lots[0]), true);
eq('vendido fecha', loteAberto({ statusLabel: 'Vendido' }), false);
eq('lance acima do inicial vale', cardDoLote({ id: 1, slug: 'x', initialBid: 5000, currentBid: 6500 }).valor, 'R$ 6.500,00');
eq('sem payload → null', lotesDaPagina('<html><body>nada</body></html>'), null);
eq('texto RSC junta os pedaços', textoRsc('<script>self.__next_f.push([1,"a\\"b"])</script><script>self.__next_f.push([1,"c"])</script>'), 'a"bc');

console.log(falhas ? `\n${falhas} falha(s), ${ok} ok` : `✓ suporte-lotes-rsc: ${ok}/${ok} asserções`);
if (falhas) process.exit(1);
