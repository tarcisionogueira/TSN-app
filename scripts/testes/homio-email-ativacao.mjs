// 29/12: o e-mail de ativação montado de verdade, com a rede simulada. Arquivo próprio porque _homio-io.js e _email.js
// leem as variáveis de ambiente na carga do módulo.
Object.assign(process.env, { VITE_SUPABASE_URL: 'http://localhost', SUPABASE_SERVICE_KEY: 'teste', HOMIO_WEBHOOK_SECRET: 'segredo-de-teste', RESEND_API_KEY: 'teste' });
import assert from 'node:assert/strict';
const enviados = [];
globalThis.fetch = async (url, o = {}) => {
  const u = String(url);
  if (u.includes('api.resend.com')) { enviados.push(JSON.parse(o.body)); return Response.json({ id: 'x' }); }
  if (u.includes('reservar_orcamento_email')) return Response.json({ permitido: true });
  return Response.json([]);
};
const { enviarEmailAtivacao } = await import('../../api/_homio-io.js');
for (const campanha of ['lancamento', 'whatsapp', 'retroativo-2026']) {
  const r = await enviarEmailAtivacao({ id: '11111111-1111-4111-8111-111111111111', nome: 'Ana Lima', email: 'ana@x.com', campanha });
  assert.equal(r.ok, true, JSON.stringify(r));
}
const [pagina, whats, retro] = enviados;
assert.match(pagina.html, /Falar no WhatsApp/);
assert.match(pagina.text, /wa\.me\/551151044959/);
for (const e of enviados) { assert.match(e.html, /Ativar minha conta/); assert.match(e.html, /pode ignorar este e-mail/); assert.doesNotMatch(e.html + e.text, /undefined|null/); }
for (const e of [whats, retro]) assert.doesNotMatch(e.html + e.text, /wa\.me/);
console.log('homio-email-ativacao: ok');
