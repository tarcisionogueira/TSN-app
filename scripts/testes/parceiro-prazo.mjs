// Prazo de 90 dias do parceiro (29/12): aviso que não saiu não conta, encerramento só quando o banco manda.
import assert from 'node:assert/strict';
Object.assign(process.env, { VITE_SUPABASE_URL: 'http://banco.teste', SUPABASE_SERVICE_KEY: 'teste' });
const { avisoPrazo, avisoFim, rodarPrazoParceiro } = await import('../../api/_parceiro-prazo.js');
const base = { user_id: 'u1', nome: 'Ana <b>', saldo: 100, protegido: 0, nivel: 1, avisos: 0, restam: 90, prazo_ate: '2027-03-29', encerrar: false };
const a = avisoPrazo(base);
assert.match(a.text, /R\$\s100,00/); assert.match(a.text, /29\/03\/2027 \(faltam 90 dias\)/); assert.ok(!a.html.includes('Ana <b>')); assert.ok(!a.text.includes('não são cancelados'));
assert.match(avisoPrazo({ ...base, protegido: 40 }).text, /40,00 que você ganhou até/); assert.match(avisoPrazo({ ...base, nivel: 4, restam: 1 }).subject, /Último aviso/);
assert.ok(!avisoFim({ nome: 'Ana', cancelado: 0 }).text.includes('deixaram de ser devidos')); assert.ok(avisoFim({ nome: 'Ana', cancelado: 5 }).text.includes('deixaram de ser devidos'));

const falso = (linhas, { email = null, encerrar = { ok: true, cancelado: 0 } } = {}) => {
  const log = { updates: [], rpc: [] };
  const cadeia = (v) => { const q = { eq: () => q, select: async () => { log.updates.push(v); return { data: [{ user_id: 'u1' }], error: null }; } }; return q; };
  return { log, auth: { admin: { getUserById: async () => ({ data: { user: { email } }, error: null }) } }, from: () => ({ update: cadeia }),
    rpc: async (f) => { log.rpc.push(f); return f === 'parceiro_prazo_pendentes' ? { data: linhas, error: null } : { data: encerrar, error: null }; } };
};
let s = falso([base]); let r = await rodarPrazoParceiro(s); assert.equal(r.falhas, 1); assert.equal(s.log.updates.length, 0, 'sem e-mail não marca');
globalThis.fetch = async () => { throw new Error('rede fora'); };
s = falso([base], { email: 'x' + '@' + 'example.com' }); r = await rodarPrazoParceiro(s);
assert.equal(r.avisos, 0); assert.equal(s.log.updates.at(-1).avisos, 0, 'marca desfeita'); assert.equal(s.log.updates.at(-1).inicio_em, null, 'prazo não começa sem o 1º aviso');
s = falso([{ ...base, encerrar: true }], { email: 'x' + '@' + 'example.com', encerrar: { ok: false, motivo: 'prazo não cumprido' } }); r = await rodarPrazoParceiro(s); assert.equal(r.encerrados, 0);
s = falso([{ ...base, nivel: 4, avisos: 4 }], { email: 'x' + '@' + 'example.com' }); r = await rodarPrazoParceiro(s); assert.equal(s.log.updates.length, 0, 'aguarda a semana do último aviso');
console.log('ok parceiro-prazo'); process.exit(0);
