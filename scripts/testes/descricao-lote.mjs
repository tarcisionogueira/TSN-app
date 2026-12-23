// Descrição do painel oficial do lote (ZUK/MEGA) — trechos do HTML real capturado em 08/10 via pg_net.
import fs from 'fs';
import { descricaoDoPainel } from '../lib/descricao-lote.mjs';
import { extrairDescricaoDoCorpo } from '../../api/_texto-imovel.js';
const F = (n) => fs.readFileSync(new URL(`./fixtures/descricao-${n}.html`, import.meta.url), 'utf8');
let ok = 0, falhas = 0;
const eq = (nome, a, b) => { const p = JSON.stringify(a) === JSON.stringify(b); p ? ok++ : falhas++; if (!p) console.log(`✗ ${nome}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };

const mega = descricaoDoPainel('MEGA', F('mega'));
eq('MEGA: começa no texto do lote', mega?.slice(0, 31), 'Construção (Casa) residencial e');
eq('MEGA: traz matrícula e ocupação', [/76\.992/.test(mega), /Ocupada/.test(mega)], [true, true]);
eq('MEGA: entidades decodificadas', /“Parque Brasília”/.test(mega), true);
eq('MEGA: não invade a aba de pagamento', /À vista/.test(mega), false);

const zuk = descricaoDoPainel('ZUK', F('zuk'));
eq('ZUK: começa no texto do lote', zuk?.slice(0, 25), 'Apartamento n° 403, local');
eq('ZUK: inclui o trecho escondido (descricao-detalhes)', /31\.321/.test(zuk), true);
eq('ZUK: não pega a lista seguinte', /Veja também/.test(zuk), false);

// GRUPOLANCE (21/12): painel "Descrição do lote" + card de "imóvel semelhante" de outra cidade (HTML real, pg_net).
const gl = descricaoDoPainel('GRUPOLANCE', F('grupolance'));
eq('GRUPOLANCE: começa no texto do lote', gl?.slice(0, 20), 'ALIENAÇÃO POR INTERM');
eq('GRUPOLANCE: não pega o card de outro lote', /Recife/.test(gl), false);
eq('genérico: card de outro lote não vira descrição', /Recife/.test(extrairDescricaoDoCorpo(F('grupolance')) || ''), false);
eq('genérico: card sozinho → null', extrairDescricaoDoCorpo('<div>Apartamento, 3 quartos, 2 vagas, 86m², Casa Amarela, Recife/PE R$ 337.500,00</div>'), null);

// FRAZAO (23/12): estrutura real, texto fictício.
const fz = descricaoDoPainel('FRAZAO', `<p class="label-destaque"> Informações sobre o Lote </p>
<div class="row"><div class="col-lg-8 col-12"><div class="card p-3"><p>CIDADE/UF - CENTRO - APARTAMENTO</p><p>Rua Exemplo, n&#186; 10. &#193;rea &#250;til: 50,00m&#178;. Matr&#237;cula 1.234.</p><p>Eventual regularização de confrontações por conta do arrematante.</p></div></div></div><div>Outro lote</div>`);
eq('FRAZAO: painel inteiro, do endereço à cláusula', [fz?.slice(0, 9), /Área útil: 50,00m²\. Matrícula 1\.234/.test(fz), /Eventual/.test(fz), /Outro lote/.test(fz)], ['CIDADE/UF', true, true, false]);

eq('sem painel → null', descricaoDoPainel('ZUK', '<html><p>Casa bonita com 3 quartos e matrícula</p></html>'), null);
eq('fonte sem regra → null', descricaoDoPainel('GLOBOLEILOES', F('mega')), null);

console.log(falhas ? `\n${falhas} falha(s), ${ok} ok` : `✓ ${ok}/${ok} asserções`);
if (falhas) process.exit(1);
