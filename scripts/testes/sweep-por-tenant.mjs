// 26/10: sweep de fonte multi-tenant — o tenant que falhou não pode aposentar o próprio acervo (LEILOTECH perdeu
// 13 lotes vivos em 26/10; SUPORTE e HASTAPUBLICA tinham a mesma forma). Ver lib/sweep-trava.mjs.
import assert from 'node:assert/strict';
import { tenantParcial, likePrefixo, MAX_PROTEGIDOS, statusSuporteDaPagina, leilaoSuporteFechado, todosFechadosNoSite } from '../lib/sweep-trava.mjs';

// Erro e paginação cortada protegem, mesmo com lote coletado.
assert.match(tenantParcial({ erro: 'Navigation timeout of 45000 ms exceeded', n: 0 }), /^erro/);
assert.match(tenantParcial({ n: 12, parcial: 'página 3 não abriu' }), /^parcial/);
// Vazio com lote ativo no banco: é o caso da Leilotech (interceptação do GraphQL vazia). Protege.
assert.equal(tenantParcial({ n: 0, ativosNoBanco: 4 }), 'vazio com 4 ativo(s) no banco');
// Vazio e banco ilegível: na dúvida, protege.
assert.match(tenantParcial({ n: 0, ativosNoBanco: null }), /ilegível/);
// Vazio sem nada no banco: não há o que proteger (catálogo vazio de verdade — tenant ligado vazio, regra do dono).
assert.equal(tenantParcial({ n: 0, ativosNoBanco: 0 }), null);
// Rodada sã: varre (o lote que saiu do site deste tenant sai do acervo).
assert.equal(tenantParcial({ n: 9, ativosNoBanco: 11 }), null);

// LIKE literal: o `_` do fonte_id não pode virar curinga.
assert.equal(likePrefixo('sl_bl_'), 'sl\\_bl\\_%');
assert.equal(likePrefixo('lt_topoleiloes_'), 'lt\\_topoleiloes\\_%');
assert.equal(likePrefixo('hastapublica_18567_'), 'hastapublica\\_18567\\_%');
assert.ok(MAX_PROTEGIDOS >= 20);

// 06/12 — tenant que esvaziou de verdade: o status do leilão na página do lote (trechos reais da Suporte).
const gs = '"numeroString":"1.1","descricao":"Terreno Urbano","observacao":null,"sobra":false,"status":12,"sucata":false'
  + ',"leilao":{"id":3,"slug":"terreno-urbano","status":99,"codigo":"2\\/2026"';
const serpa = '"sobra":false,"status":13,"sucata":false … "id":237,"slug":"imovel-edificado-galpoes","status":98,"codigo":"35\\/2026"';
const vivo = '"sobra":false,"status":1,"sucata":false … "id":88,"slug":"leilao-bueno","status":3,"codigo":"9\\/2026"';
assert.deepEqual(statusSuporteDaPagina(gs), { leilao: 99, lote: 12 });
assert.deepEqual(statusSuporteDaPagina(serpa), { leilao: 98, lote: 13 });
assert.deepEqual(statusSuporteDaPagina(vivo), { leilao: 3, lote: 1 });
// JSON dentro de string JS (aspas escapadas) também é lido.
assert.equal(statusSuporteDaPagina('\\"slug\\":\\"x\\",\\"status\\":99').leilao, 99);
assert.ok(leilaoSuporteFechado(statusSuporteDaPagina(gs)));
assert.ok(!leilaoSuporteFechado(statusSuporteDaPagina(vivo)));
// Página sem o JSON (mudou o template, abriu um captcha) NÃO prova fechamento.
assert.deepEqual(statusSuporteDaPagina('<html>Buscador</html>'), { leilao: null, lote: null });
assert.ok(!leilaoSuporteFechado(statusSuporteDaPagina('<html></html>')));
// Veredito: todos fechados libera; um aberto, um ilegível ou nenhum conferido protege.
assert.ok(todosFechadosNoSite([statusSuporteDaPagina(gs), statusSuporteDaPagina(serpa)]));
assert.ok(!todosFechadosNoSite([statusSuporteDaPagina(gs), statusSuporteDaPagina(vivo)]));
assert.ok(!todosFechadosNoSite([statusSuporteDaPagina(gs), { leilao: null, lote: null }]));
assert.ok(!todosFechadosNoSite([]));
console.log('sweep-por-tenant: ok');
