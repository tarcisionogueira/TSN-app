// Rota /api/veiculo-anexo com Supabase simulado: papel, caminho, formato, agrupamento do aviso e exclusão.
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL = 'https://sb.test'; process.env.SUPABASE_SERVICE_KEY = 'k'; process.env.VITE_SUPABASE_ANON_KEY = 'a';
const { default: rota } = await import('../../api/veiculo-anexo.js');

const CASO = '11111111-1111-4111-8111-111111111111', ID = '22222222-2222-4222-8222-222222222222';
const PATH = `veiculos/${CASO}/${ID}-nota.pdf`;
let papel, conteudo, tamanho, fila, chamadas, apagaStatus;
const zera = () => { papel = 'admin'; conteudo = '%PDF-1.4 teste'; tamanho = 14; fila = true; chamadas = []; apagaStatus = 200; };
const J = (b, s = 200, h = {}) => new Response(JSON.stringify(b), { status: s, headers: h });
globalThis.fetch = async (url, o = {}) => {
  const u = String(url), m = o.method || 'GET';
  chamadas.push(`${m} ${u.replace('https://sb.test', '')}`);
  if (u.endsWith('/auth/v1/user')) return J({ id: ID });
  if (u.includes('/auth/v1/admin/users/')) return J({ email: 'Cliente@Exemplo.com' });
  if (u.includes('/storage/v1/object/')) return m === 'DELETE' ? J({}, apagaStatus)
    : new Response(conteudo, { status: 206, headers: { 'content-range': `bytes 0-13/${tamanho}`, 'content-type': 'application/pdf' } });
  if (u.includes('perfis?') && u.includes('role')) return J([{ role: papel, funcao_equipe: null }]);
  if (u.includes('perfis?')) return J([{ nome: 'Ana Souza' }]);
  if (u.includes('veiculo_casos?')) return J([{ id: CASO, cliente_id: ID, titulo: 'Tracker' }]);
  if (u.includes('rpc/veiculo_anexo_enfileirar_email')) { chamadas.email = JSON.parse(o.body); return fila === 'erro' ? J({}, 500) : J(fila); }
  if (u.includes('veiculo_caso_anexos')) return m === 'POST' ? J([{ id: ID }], 201) : m === 'DELETE' ? J([{ id: ID }]) : J(u.includes('storage_path=eq') ? [] : [{ id: ID, storage_path: PATH }]);
  throw new Error(`fetch inesperado ${m} ${u}`);
};
const pede = async (method, body) => { const r = await rota(new Request('https://x/api/veiculo-anexo', { method, headers: { authorization: 'Bearer t' }, body: JSON.stringify(body) })); return { s: r.status, ...(await r.json()) }; };
const corpo = { caso_id: CASO, tipo: 'nota_arrematacao', nome: 'Nota.pdf', storage_path: PATH };
const fez = (t) => chamadas.some((c) => c.includes(t));

zera(); let r = await pede('POST', corpo);
assert.equal(r.s, 200); assert.equal(r.email, 'enfileirado'); assert.equal(chamadas.email.p_destinatario, 'cliente@exemplo.com');
zera(); fila = false; assert.equal((await pede('POST', corpo)).email, 'agrupado');
zera(); fila = 'erro'; r = await pede('POST', corpo); assert.equal(r.ok, true); assert.match(r.aviso, /não foi enfileirado/);
zera(); r = await pede('POST', { ...corpo, visivel_cliente: false }); assert.equal(r.ok, true); assert.ok(!fez('rpc/'));
zera(); papel = 'assessorado'; assert.equal((await pede('POST', corpo)).s, 403); assert.ok(!fez('storage'));
zera(); assert.equal((await pede('POST', { ...corpo, storage_path: `casos/${CASO}/${ID}-x.pdf` })).s, 400); assert.ok(!fez('storage'));
zera(); assert.equal((await pede('POST', { ...corpo, storage_path: `veiculos/${CASO}/../${ID}-x.pdf` })).s, 400);
zera(); conteudo = '<html>x</html>'; assert.equal((await pede('POST', corpo)).s, 415); assert.ok(fez('DELETE /storage'));
zera(); tamanho = 21 * 1024 * 1024; assert.equal((await pede('POST', corpo)).s, 413); assert.ok(fez('DELETE /storage'));
zera(); papel = 'analista'; assert.equal((await pede('DELETE', { anexo_id: ID })).s, 403); assert.ok(!fez('DELETE /storage'));
zera(); assert.equal((await pede('DELETE', { anexo_id: ID })).ok, true); assert.ok(fez('DELETE /storage') && fez('DELETE /rest'));
zera(); apagaStatus = 500; assert.equal((await pede('DELETE', { anexo_id: ID })).s, 502); assert.ok(!fez('DELETE /rest'));
console.log('veiculo-anexo-rota: ok');
