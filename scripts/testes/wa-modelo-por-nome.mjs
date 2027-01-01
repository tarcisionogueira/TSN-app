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
process.env.SUPABASE_URL ||= 'http://localhost'; process.env.SUPABASE_SERVICE_KEY ||= 'teste';
const { avisosDeAprovacao, eventoDaConta } = await import('../../api/whatsapp-webhook.js');
const ev = (event, nome) => eventoDaConta('message_template_status_update', { event, reason: 'NONE', message_template_name: nome });
assert.equal(avisosDeAprovacao([ev('APPROVED', 'pro_primeiro_mes')]).length, 1);
assert.equal(avisosDeAprovacao([ev('APPROVED', 'outro'), ev('PENDING', 'pro_primeiro_mes'), ev('REJECTED', 'pro_primeiro_mes')]).length, 0);
assert.ok(ev('REJECTED', 'pro_primeiro_mes').critico);
console.log('wa-modelo-por-nome: ok');
