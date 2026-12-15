// Link de envio de documentos (15/12): o código só entrega arquivo, e só na pasta da pessoa dele.
import assert from 'node:assert/strict';
process.env.SUPABASE_URL = 'http://sb.teste'; process.env.SUPABASE_SERVICE_KEY = 'svc';
delete process.env.VITE_SUPABASE_URL;
const m = await import('../../api/link-documentos.js');
const U = '11111111-1111-4111-8111-111111111111', EQ = '22222222-2222-4222-8222-222222222222';
const COD = 'a'.repeat(32), H = m.hashCodigo(COD);
const pdf = new TextEncoder().encode('%PDF-1.4 teste');
let link, docs, arquivo, tipoArq, apagados, role, regravou;
const zerar = () => { link = { codigo_hash: H, user_id: U, criado_por: null, expira_em: new Date(Date.now() + 1e6).toISOString(), cancelado_em: null, envios: 0 }; docs = []; arquivo = pdf; tipoArq = 'application/pdf'; apagados = 0; regravou = null; role = 'admin'; };
const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s });
globalThis.fetch = async (url, o = {}) => {
  const u = String(url), met = o.method || 'GET';
  if (u.includes('/auth/v1/user')) return o.headers.Authorization === 'Bearer ok' ? J({ id: EQ }) : J({}, 401);
  if (u.includes('/perfis?')) return J([{ id: U, nome: 'Maria Silva', role }]);
  if (u.includes('/link_documentos')) { if (met === 'GET') return J(u.includes(H) && link ? [link] : []); if (met === 'PATCH') { Object.assign(link, JSON.parse(o.body)); return J([{}]); } return new Response(null, { status: 201 }); }
  if (u.includes('/usuario_docs')) { if (met === 'POST') { docs.push(JSON.parse(o.body)); return new Response(null, { status: 201 }); } const q = new URL(u).searchParams.get('url'); return J(q.startsWith('like') ? docs : docs.filter((d) => `eq.${d.url}` === q)); }
  if (u.includes('/object/upload/sign/')) return J({ url: '/object/upload/sign/documentos/x?token=TK' });
  if (u.includes('/object/')) { if (met === 'DELETE') { apagados++; return J({}); } if (met === 'POST') { regravou = o.headers['Content-Type']; return J({}); } return arquivo ? new Response(arquivo, { headers: { 'content-type': tipoArq } }) : J({}, 404); }
  throw new Error(`fetch inesperado ${u}`);
};
const ir = async (acao, body, auth) => { let st = 0, out; const res = { setHeader() {}, status(s) { st = s; return this; }, json(b) { out = b; } };
  await m.default({ method: 'POST', url: `/api/link-documentos?acao=${acao}`, headers: auth ? { authorization: `Bearer ${auth}` } : {}, body }, res); return { st, ...out }; };

zerar();
assert.equal((await ir('criar', { user_id: U })).st, 401);
role = 'explorador'; assert.equal((await ir('criar', { user_id: U }, 'ok')).st, 403);
role = 'admin'; let r = await ir('criar', { user_id: U }, 'ok');
assert.match(r.url, /\/#\/enviar-documentos\?c=[a-f0-9]{32}$/); assert.equal(r.nome, 'Maria');

r = await ir('abrir', { codigo: COD }); assert.deepEqual([r.st, r.nome, r.recebidos], [200, 'Maria', []]);
assert.equal((await ir('abrir', { codigo: 'b'.repeat(32) })).st, 410);
assert.equal((await ir('preparar', { codigo: COD, nome: 'x.pdf', tamanho: 21 * 1024 * 1024 })).st, 413);
const p = await ir('preparar', { codigo: COD, nome: '../../CNH João ção.pdf', tamanho: 10 });
assert.equal(p.token, 'TK'); assert.ok(m.caminhoEhDoLink(p.path, U, H), p.path); assert.equal(link.envios, 1);
assert.match(p.path, /^pessoais\/[0-9a-f-]{36}\/[A-Za-z0-9._-]+$/, 'mesmo formato que a checagem de saúde aceita');

r = await ir('confirmar', { codigo: COD, path: p.path, tipo: 'pessoal_rg_cnh' });
assert.deepEqual([r.st, docs.length, docs[0].user_id, docs[0].tipo], [200, 1, U, 'pessoal_rg_cnh']);
r = await ir('confirmar', { codigo: COD, path: p.path, tipo: 'pessoal_rg_cnh' }); assert.deepEqual([r.st, docs.length], [200, 1], 'repetir não duplica');
assert.deepEqual((await ir('abrir', { codigo: COD })).recebidos, ['pessoal_rg_cnh']);

// Arquivo de outra pessoa ou de outro link nunca é registrado.
for (const ruim of [`pessoais/${EQ}/link${H.slice(0, 12)}_1_x.pdf`, `pessoais/${U}/1_x.pdf`, `${p.path}/../x`, '']) assert.equal((await ir('confirmar', { codigo: COD, path: ruim, tipo: 'pessoal_cpf' })).st, 400, ruim);
const p2 = m.caminhoDoEnvio(U, H, 'x.html');
assert.equal((await ir('confirmar', { codigo: COD, path: p2, tipo: 'kyc_selfie' })).st, 400);
arquivo = new Uint8Array([0, 1, 2, 3]); assert.equal((await ir('confirmar', { codigo: COD, path: p2, tipo: 'pessoal_cpf' })).st, 415); assert.equal(apagados, 1);
arquivo = new TextEncoder().encode('<script>alert(1)</script>'); tipoArq = 'text/html';
assert.equal((await ir('confirmar', { codigo: COD, path: p2, tipo: 'pessoal_cpf' })).st, 200); assert.match(regravou, /^text\/plain/);
arquivo = null; assert.equal((await ir('confirmar', { codigo: COD, path: m.caminhoDoEnvio(U, H, 'y.pdf', 5), tipo: 'pessoal_cpf' })).st, 409);

link.expira_em = '2020-01-01'; assert.equal((await ir('preparar', { codigo: COD, nome: 'x', tamanho: 1 })).motivo, 'expirado');
zerar(); await ir('cancelar', { user_id: U }, 'ok'); assert.equal((await ir('abrir', { codigo: COD })).motivo, 'cancelado');
zerar(); link.envios = 60; assert.equal((await ir('preparar', { codigo: COD, nome: 'x', tamanho: 1 })).st, 429);
console.log('link-documentos: ok');
