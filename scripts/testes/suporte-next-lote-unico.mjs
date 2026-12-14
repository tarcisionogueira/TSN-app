// 13/12 (Luiz Lobato, front "openleiloes"): leilão de lote único não lista card — a página redireciona ao lote
// (NEXT_REDIRECT no payload RSC). Sem ler o redirecionamento, 0 lote e a fonte aparecia "fora do ar".
import assert from 'node:assert/strict';
import { PORTAL } from '../lib/suporte-next-parse.mjs';

const base = 'https://luizlobatoleiloeiro.com.br';
const html = '<html><body><script>$RX("B:0","NEXT_REDIRECT;replace;/lote/casa-rua-joao-camelo-155-belo-horizonte-mg;307;")</script></body></html>';
const r = PORTAL.extrairUrlsDeLoteVeiculo(html, base);
assert.deepEqual([...r.values()], [`${base}/lote/casa-rua-joao-camelo-155-belo-horizonte-mg`]);
assert.equal(PORTAL.imovelAbertoNoCard(`${base}/lote/casa-rua-joao-camelo-155-belo-horizonte-mg`), true, 'leilão veio dos abertos: lote candidato');
// Página com cards não usa o redirecionamento (o card decide).
assert.equal(PORTAL.extrairUrlsDeLoteVeiculo('<html></html>', base).size, 0);
console.log('suporte-next-lote-unico: ok');
