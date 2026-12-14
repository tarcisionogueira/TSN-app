// 14/12 (dono): IA completa para plano pago; nível BÁSICO (dossiê, dúvida geral, acervo, planos) para os demais,
// recomendando o Investidor Pro quando pedirem algo elaborado.
import assert from 'node:assert/strict';
process.env.SUPABASE_URL ||= 'http://x'; process.env.SUPABASE_SERVICE_KEY ||= 'x';
const { textoNivelAtendimento } = await import('../../api/whatsapp-responder.js');
assert.match(textoNivelAtendimento({ role: 'top2' }), /COMPLETO/);
assert.match(textoNivelAtendimento({ role: 'assessorado_anual' }), /COMPLETO/);
assert.match(textoNivelAtendimento({ role: 'admin' }), /COMPLETO/);
assert.match(textoNivelAtendimento({ role: 'veiculos' }), /COMPLETO/);
for (const p of [null, { role: 'explorador' }]) {
  const t = textoNivelAtendimento(p);
  assert.match(t, /BÁSICO/); assert.match(t, /\[\[OFERTA: investidor_pro\]\]/); assert.match(t, /DOSSIÊ/);
}
console.log('ok — nível de atendimento: pago completo, demais básico com recomendação do Investidor Pro');
