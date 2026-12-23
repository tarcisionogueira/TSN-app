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

// Sala: falha passageira tenta de novo; recusa definitiva devolve o motivo E avisa a equipe (toda reunião tem de ser transcrita).
Object.assign(process.env, { GOOGLE_MEET_CLIENT_ID: 'c', GOOGLE_MEET_CLIENT_SECRET: 's' });
const { criarSalaMeet } = await import('../../api/_meet.js');
function google(respostas) {
  const log = [];
  globalThis.fetch = async (url, o = {}) => {
    const u = String(url); const j = (b, status = 200) => new Response(JSON.stringify(b), { status }); log.push(u);
    if (u.includes('google_credencial')) return j([{ refresh_token: 'r', escopos: 'https://www.googleapis.com/auth/meetings.space.created https://www.googleapis.com/auth/meetings.space.settings https://www.googleapis.com/auth/meetings.space.readonly' }]);
    if (u.includes('oauth2')) return j({ access_token: 'tk', expires_in: 3600 });
    if (u.endsWith('/v2/spaces')) { const st = respostas.shift(); return st === 200 ? j({ name: 'spaces/n', meetingUri: 'https://meet.google.com/x', config: JSON.parse(o.body).config }) : j({ error: { message: `erro ${st}` } }, st); }
    return j([]);
  };
  return log;
}
const dados = { titulo: 't', inicioISO: '2026-12-28T12:00:00Z', origem: 'avaliacao', refId: 1 };
const avisou = (log) => log.some((u) => u.includes('perfis?role=eq.admin'));
let log = google([503, 200]); let r = await criarSalaMeet(dados);
assert.equal(r.sala?.transcricaoAuto, true); assert.equal(avisou(log), false);
log = google([400, 400]); r = await criarSalaMeet(dados);
assert.equal(r.sala, null); assert.match(r.motivo, /erro 400/); assert.equal(avisou(log), true);
log = google([400, 200]); r = await criarSalaMeet(dados); // saiu, mas sem transcrição
assert.equal(r.sala.transcricaoAuto, false); assert.equal(avisou(log), true);
console.log('sala sem transcrição avisa a equipe: ok');
