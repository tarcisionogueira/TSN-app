// A assessoria só conclui com posse E registro, e falha de leitura nunca rebaixa o cliente (15/12).
import assert from 'node:assert/strict';
Object.assign(process.env, { VITE_SUPABASE_URL: 'http://sb.local', SUPABASE_URL: 'http://sb.local', SUPABASE_SERVICE_KEY: 'k', VITE_SUPABASE_ANON_KEY: 'a', ASAAS_API_KEY: 'x' });
const CLI = '00000000-0000-4000-8000-000000000002';
let st;
const novo = (x = {}) => { st = { quem: 'adm', caso: { id: 'c1', cliente_id: CLI, arrematado_em: '2026-04-17', posse_em: null, registro_em: null, status_etapa: 'arrematado' }, role: 'assessorado', outros: [], saldo: 0, mp: [], falha: null, asaas: null, ...x }; };
globalThis.fetch = async (url, o = {}) => {
  const u = decodeURIComponent(String(url)); const m = o.method || 'GET';
  const ok = (b) => new Response(JSON.stringify(b), { status: 200 });
  if (st.falha && st.falha(u, m, o.body)) return new Response('x', { status: 500 });
  if (u.includes('/auth/v1/user')) return ok({ id: st.quem === 'adm' ? 'adm' : CLI });
  if (u.includes('perfis?id=eq.adm')) return ok([{ role: 'admin' }]);
  if (u.includes('asaas.com')) return ok({ data: [] });
  if (u.includes('perfis?')) { if (m === 'PATCH') st.role = JSON.parse(o.body).role; return ok([{ role: st.role, asaas_id: st.asaas }]); }
  if (u.includes('rpc/assessoria_saldo_contratado')) return ok(st.saldo);
  if (u.includes('mp_assinaturas')) return ok(st.mp);
  if (u.includes('id=neq.')) { assert.match(u, /or=\(posse_em\.is\.null,registro_em\.is\.null\)/); return ok(st.outros); }
  if (u.includes('casos?')) { if (m === 'PATCH') Object.assign(st.caso, JSON.parse(o.body)); return ok([{ ...st.caso }]); }
  throw new Error('fetch inesperado ' + u);
};
const { default: h, validarData } = await import('../../api/marcar-posse.js');
const post = async (extra = {}) => {
  const r = await h(new Request('http://x', { method: 'POST', headers: { Authorization: 'Bearer a.b.c' }, body: JSON.stringify({ caso_id: 'c1', ...extra }) }));
  return { s: r.status, ...(await r.json()) };
};
const REG = { registro_em: '2026-07-16' };
console.error = () => {};

novo(); let d = await post();
assert.deepEqual([d.s, d.concluida, st.role], [200, false, 'assessorado'], 'só posse não conclui');
d = await post(REG);
assert.deepEqual([d.concluiu_agora, d.reduziu, st.role], [true, true, 'explorador'], 'posse → registro conclui');

novo(); d = await post(REG);
assert.deepEqual([d.concluida, st.role, st.caso.status_etapa], [false, 'assessorado', 'arrematado'], 'só registro não conclui');
st.quem = 'cli'; d = await post();
assert.deepEqual([d.concluiu_agora, st.role], [true, 'explorador'], 'registro → posse (pelo cliente) conclui');

st.role = 'assessorado'; st.quem = 'adm'; d = await post({ registro_em: '2026-07-17' });
assert.deepEqual([d.concluiu_agora, st.role, st.caso.registro_em.slice(0, 10)], [false, 'assessorado', '2026-07-17'], 'corrigir data não rebaixa');

novo({ quem: 'cli' }); d = await post(REG); assert.deepEqual([d.s, st.caso.registro_em], [403, null], 'cliente não grava registro');
novo(); st.caso.arrematado_em = null; assert.equal((await post(REG)).s, 409);
novo(); assert.equal((await post({ registro_em: '2099-01-01' })).s, 400);
for (const v of ['2026-02-30', '16/07/2026', '', null]) assert.equal(validarData(v), null);
const noite = Date.parse('2026-12-16T01:00:00Z'); // 22h de 15/12 em Brasília
assert.equal(validarData('2026-12-16', noite), null); assert.ok(validarData('2026-12-15', noite));

novo({ outros: [{ id: 'c2' }] }); st.caso.posse_em = '2026-12-08'; d = await post(REG);
assert.deepEqual([d.concluiu_agora, d.outro_imovel_em_assessoria, st.role], [true, true, 'assessorado'], 'outro imóvel aberto mantém');
novo({ saldo: 1 }); st.caso.posse_em = '2026-12-08'; d = await post(REG);
assert.deepEqual([d.concluiu_agora, d.reduziu, st.role], [true, false, 'assessorado'], 'imóvel pago sem arremate mantém');
novo({ mp: [{}] }); st.caso.posse_em = '2026-12-08'; await post(REG); assert.equal(st.role, 'top2');
novo({ role: 'clube' }); st.caso.posse_em = '2026-12-08'; await post(REG); assert.equal(st.role, 'clube');

for (const [nome, f] of Object.entries({
  outros: (u) => u.includes('id=neq.'), saldo: (u) => u.includes('rpc/assessoria_saldo_contratado'), mp: (u) => u.includes('mp_assinaturas'), asaas: (u) => u.includes('asaas.com'),
  perfil: (u, m) => u.includes('perfis?id=eq.0') && m === 'GET', rolePatch: (u, m) => u.includes('perfis?') && m === 'PATCH',
})) {
  novo({ falha: f, asaas: 'cus_1' }); st.caso.posse_em = '2026-12-08'; d = await post(REG);
  assert.deepEqual([d.s, st.role, st.caso.registro_em], [502, 'assessorado', null], `falha em ${nome}: nada muda`);
  st.falha = null; d = await post(REG); assert.equal(d.concluiu_agora, true, `${nome}: repetir funciona`);
}
console.log('marcar-posse-registro: ok');
