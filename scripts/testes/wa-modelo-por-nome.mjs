// 01/01/2027: pedir um modelo por nome manda só ele à Meta.
import assert from 'node:assert/strict';
const { criarModelos, MODELOS } = await import('../../api/_wa-modelos.js');
const posts = [];
const chamar = async (m, _u, corpo) => { if (m === 'GET') return { ok: { data: [] } }; posts.push(corpo); return { ok: { id: '1', status: 'PENDING', category: corpo.category } }; };
const r = await criarModelos(chamar, 'w', 't', 'pro_primeiro_mes');
assert.equal(posts.length, 1); assert.equal(posts[0].name, 'pro_primeiro_mes'); assert.equal(posts[0].rotulos, undefined);
assert.match(posts[0].components[0].text, /R\$ 1 no primeiro mês.*R\$ 89,90 por mês/); assert.equal(r.ok.modelos[0].status, 'PENDING');
posts.length = 0; assert.ok((await criarModelos(chamar, 'w', 't', 'nao_existe')).erro); assert.equal(posts.length, 0);
await criarModelos(chamar, 'w', 't'); assert.equal(posts.length, MODELOS.length);
console.log('wa-modelo-por-nome: ok');
