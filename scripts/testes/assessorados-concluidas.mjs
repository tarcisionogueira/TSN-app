// Concluída = posse E registro (dono, 15/12); e operação CONCLUÍDA não some de /assessorados quando a posse tira o cliente do plano (15/12, caso Matheus).
import assert from 'node:assert/strict';
process.env.VITE_SUPABASE_URL = 'http://sb.local';
process.env.SUPABASE_URL = 'http://sb.local';
process.env.SUPABASE_SERVICE_KEY = 'k';
process.env.VITE_SUPABASE_ANON_KEY = 'a';

const ADM = '00000000-0000-4000-8000-000000000001';
const MAT = '00000000-0000-4000-8000-000000000002';
const RAF = '00000000-0000-4000-8000-000000000003';
const SO1 = '00000000-0000-4000-8000-000000000004';
let falharPosse = false;
globalThis.fetch = async (url) => {
  const u = decodeURIComponent(String(url));
  const ok = (b) => new Response(JSON.stringify(b), { status: 200 });
  if (u.includes('/auth/v1/user')) return ok({ id: ADM, email: 'a@b.c' });
  if (u.includes(`perfis?id=eq.${ADM}`)) return ok([{ role: 'admin', ativo: true }]);
  if (u.includes('perfis?role=eq.assessorado')) return ok([{ id: RAF }]);
  if (u.includes('casos?or=(posse_em.not.is.null')) return falharPosse ? new Response('x', { status: 500 }) : ok([{ cliente_id: MAT }, { cliente_id: SO1 }]);
  if (u.includes('perfis?id=in.')) {
    return ok([{ id: MAT, nome: 'Matheus', role: 'explorador' }, { id: RAF, nome: 'Rafael', role: 'assessorado' }, { id: SO1, nome: 'Só um', role: 'explorador' }].filter((p) => u.includes(p.id)));
  }
  if (u.includes('casos?cliente_id=in.') && u.includes('juridico_status')) {
    return ok([
      { id: 'c1', cliente_id: MAT, arrematado_em: '2026-04-17', posse_em: '2026-12-08', registro_em: '2026-07-16' },
      { id: 'c3', cliente_id: SO1, arrematado_em: '2026-04-17', posse_em: '2026-12-08', registro_em: null },
      { id: 'c4', cliente_id: SO1, arrematado_em: null, posse_em: null, registro_em: '2026-12-08' },
      { id: 'c2', cliente_id: RAF, arrematado_em: '2026-07-14', posse_em: null },
    ].filter((c) => u.includes(c.cliente_id)));
  }
  return ok([]);
};
const { default: handler } = await import('../../api/admin-assessorados.js');
const chamar = async () => {
  const r = await handler(new Request('http://x/api/admin-assessorados', { headers: { Authorization: 'Bearer aaa.bbb.ccc' } }));
  assert.equal(r.status, 200, await r.clone().text());
  return r.json();
};

let d = await chamar();
const m = d.clientes.find((c) => c.id === MAT);
assert.ok(m, 'cliente com posse aparece mesmo fora do plano');
assert.deepEqual([m.contratadas, m.em_andamento, m.concluidas, m.pode_designar], [0, 0, 1, false]);
const r = d.clientes.find((c) => c.id === RAF);
assert.deepEqual([r.em_andamento, r.concluidas, r.pode_designar], [1, 0, true]);
const s1 = d.clientes.find((c) => c.id === SO1);
assert.deepEqual([s1.contratadas, s1.em_andamento, s1.concluidas], [0, 2, 0], 'só posse ou só registro = em andamento');
assert.equal(d.aviso, null);

falharPosse = true;
d = await chamar();
assert.match(d.aviso, /concluídas/, 'leitura que falha vira aviso, não zero calado');
console.log('assessorados-concluidas: ok');
