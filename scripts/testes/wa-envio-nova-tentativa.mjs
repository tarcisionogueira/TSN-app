// 28/12 (Carmen): Meta 500 (#131000) deixou a pessoa sem resposta. Repete só o que a Meta declarou não ter enviado. Sem rede.
import assert from 'node:assert/strict';
const { enviarTextoOficial } = await import('../../api/_whatsapp-envio.js');
const erro = (status, code) => new Response(JSON.stringify({ error: { code, message: `(#${code}) x` } }), { status });
const ok = () => new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 });
const rodar = async (...fila) => {
  let n = 0; const esperas = [];
  const fetchImpl = async () => { const f = fila[n]; n += 1; if (!f) throw new Error('chamada a mais'); return f(); };
  const saida = await enviarTextoOficial('5511', 'oi', { token: 't', phoneId: 'p', fetchImpl, esperar: async (ms) => { esperas.push(ms); } }).catch((e) => e);
  return { saida, n, esperas };
};
let r = await rodar(ok); assert.deepEqual([r.saida, r.n], ['wamid.1', 1]);
r = await rodar(() => erro(500, 131000), ok); assert.deepEqual([r.saida, r.n], ['wamid.1', 2]);
r = await rodar(() => erro(400, 131056), ok); assert.equal(r.saida, 'wamid.1'); assert.ok(r.esperas[0] >= 6000);
r = await rodar(...Array(3).fill(() => erro(500, 131000))); assert.match(r.saida.message, /131000/); assert.equal(r.n, 3);
// Pode ter chegado, ou não adianta repetir: uma chamada só.
for (const f of [() => new Response('<html>', { status: 502 }), () => new Response('{}', { status: 200 }), () => { throw new Error('timeout'); }, () => erro(400, 100), () => erro(400, 131026)]) {
  r = await rodar(f, ok); assert.ok(r.saida instanceof Error); assert.equal(r.n, 1);
}
console.log('OK: nova tentativa só quando a Meta declara que não enviou');
