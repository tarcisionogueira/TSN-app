// 26/12 (dono): crítico avisa uma vez, "normalizou" não vai ao celular e o que ficou calado de madrugada sai num push só.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
process.env.SUPABASE_URL = 'https://sb.teste'; process.env.SUPABASE_SERVICE_KEY = 'teste';
const chamadas = []; let pendentes = [];
globalThis.fetch = async (url) => {
  const u = String(url); chamadas.push(u);
  if (u.includes('alerta_resolver_chave')) return new Response(JSON.stringify({ resolvido: true, id: 1, nivel: 'critico', titulo: 'x' }));
  if (u.includes('alertas_pendentes_aviso')) return new Response(JSON.stringify(pendentes));
  return new Response('[]');
};
const { resolverAlerta, avisarPendentes } = await import('../../api/_alertas.js');
const buscouDono = () => chamadas.filter((u) => u.includes('/perfis?')).length;

assert.equal((await resolverAlerta('health:x')).resolvido, true);
assert.equal(buscouDono(), 0, 'normalizou não gera push');
assert.equal(await avisarPendentes(), 0);
assert.equal(buscouDono(), 0, 'sem pendente, sem push');
pendentes = [{ id: 1, titulo: 'a' }, { id: 2, titulo: 'b' }];
assert.equal(await avisarPendentes(), 2);
assert.equal(buscouDono(), 1, 'dois pendentes, um push');

// O health-check das 7h de Brasília é quem solta os pendentes: antes das 7h o banco ainda segura.
const { crons } = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
assert.equal(crons.find((c) => c.path === '/api/health-check').schedule, '0 10,22 * * *');
console.log('alertas-menos-push: ok');
