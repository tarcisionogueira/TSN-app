// 29/12 (dono): saque por pedido e pagamento manual encerrados. Regra ligada OU ilegível = ninguém pede nem paga à mão.
import assert from 'node:assert/strict';
process.env.SUPABASE_URL = 'https://x.test'; process.env.VITE_SUPABASE_URL = 'https://x.test'; process.env.SUPABASE_SERVICE_KEY = 'teste'; process.env.VITE_SUPABASE_ANON_KEY = 'teste';
const EU = '11111111-1111-4111-8111-111111111111', PARC = '22222222-2222-4222-8222-222222222222';
let regra, papel = 'admin', perfis = [], chamadas = [];
globalThis.fetch = async (u, o = {}) => {
  const url = String(u), m = o.method || 'GET'; chamadas.push(`${m} ${url}`);
  const r = (d, s = 200) => new Response(JSON.stringify(d), { status: s });
  if (url.includes('/auth/v1/user')) return r({ id: EU, email: 'a@b.c', aud: 'authenticated' });
  if (url.includes('/rpc/regra')) return regra === 'falha' ? r({}, 500) : r(regra);
  if (url.includes('/perfis') && m === 'PATCH') return r(perfis);
  if (url.includes('/perfis')) return r([{ role: papel }]);
  if (url.includes('/rpc/saque_avaliar')) return r({ permitido: false, motivo: 'chegou ao avaliador', faltando: ['x'] });
  return r([]);
};
const { default: h } = await import('../../api/saque.js');
let n = 0;
const chama = async (method, body) => { chamadas = []; const x = await h(new Request('https://app.test/api/saque', { method, body: JSON.stringify(body), headers: { Authorization: `Bearer a.b.${n}`, 'Content-Type': 'application/json', 'x-real-ip': `1.1.1.${n++}` } })); return [x.status, await x.json()]; };
for (const v of [{ ativo: true }, 'falha']) {
  regra = v;
  let [s, d] = await chama('POST', { valor: 10 });
  assert.equal(s, 409, JSON.stringify(d)); assert.ok(d.somente_automatico);
  assert.ok(!chamadas.some((c) => /solicitar_saque|saldo_lancamentos/.test(c)));
  for (const acao of ['pagar_todos', 'pagar', 'aprovar_pj']) { [s] = await chama('PATCH', { acao }); assert.equal(s, 409, acao); }
  assert.ok(!chamadas.some((c) => c.startsWith('PATCH')));
}
regra = null; // regra desligada → volta ao fluxo antigo
let [s, d] = await chama('POST', { valor: 11 }); assert.equal(s, 422); assert.equal(d.error, 'chegou ao avaliador');
regra = { ativo: true };
[s] = await chama('PATCH', { acao: 'validar_empresa', user_id: EU, cnpj: '1' }); assert.equal(s, 403);
[s] = await chama('PATCH', { acao: 'validar_empresa', user_id: PARC, cnpj: '1' }); assert.equal(s, 409); // CNPJ mudou: 0 linhas
perfis = [{ pj_validada_em: 'agora' }];
[s] = await chama('PATCH', { acao: 'validar_empresa', user_id: PARC, cnpj: '1' }); assert.equal(s, 200);
papel = 'top2';
[s] = await chama('PATCH', { acao: 'validar_empresa', user_id: PARC, cnpj: '1' }); assert.equal(s, 403);
console.log('ok repasse-automatico');
