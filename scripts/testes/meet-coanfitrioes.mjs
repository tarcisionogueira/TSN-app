// Coanfitriões da sala (23/12): a equipe entra como COHOST; recusa do Google fica registrada e não derruba a sala.
import assert from 'node:assert/strict';
process.env.SUPABASE_URL = 'https://sb.teste'; process.env.SUPABASE_SERVICE_KEY = 'x';
const { incluirCoanfitrioes } = await import('../../api/_meet.js');
let chamadas;
function falso(statusMeet) {
  chamadas = [];
  globalThis.fetch = async (url, o = {}) => {
    const u = String(url); const body = o.body ? JSON.parse(o.body) : null; chamadas.push({ u, m: o.method || 'GET', body });
    if (u.includes('/auth/v1/admin/users/')) return new Response(JSON.stringify({ email: 'equipe@exemplo.com' }));
    if (u.includes('/members')) return new Response(JSON.stringify(statusMeet === 200 ? { name: 'm' } : { error: { message: 'recusado' } }), { status: statusMeet });
    if (u.includes('/perfis?')) return new Response(JSON.stringify([{ id: 'p1' }]));
    return new Response(null, { status: 204 });
  };
}
const patch = () => chamadas.find((c) => c.m === 'PATCH').body;
falso(200); assert.equal(await incluirCoanfitrioes('tk', { space_name: 'spaces/a' }), true);
assert.deepEqual(chamadas.find((c) => c.u.endsWith('spaces/a/members')).body, { email: 'equipe@exemplo.com', role: 'COHOST' });
assert.deepEqual(patch(), { coanfitrioes: 1, coanfitrioes_erro: null, coanfitrioes_tentativas: 1 });
falso(409); assert.equal(await incluirCoanfitrioes('tk', { space_name: 'spaces/a' }), true);
falso(403); assert.equal(await incluirCoanfitrioes('tk', { space_name: 'spaces/a', coanfitrioes_tentativas: 2 }), false);
assert.equal(patch().coanfitrioes, null); assert.match(patch().coanfitrioes_erro, /recusado/); assert.equal(patch().coanfitrioes_tentativas, 3);
console.log('meet coanfitriões: ok');
