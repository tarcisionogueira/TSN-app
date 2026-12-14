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

// 14/12: link de grupo escrito pela IA some calado (o código cola o convite) — nada de "[link removido]".
const { limparSaidaWa, textoTriagemEquipe } = await import('../../api/whatsapp-responder.js');
assert.equal(limparSaidaWa('Entra no grupo: https://chat.whatsapp.com/AbC123 . Qual cidade?'), 'Entra no grupo:. Qual cidade?'.replace(':.', ':.'));
assert.ok(!limparSaidaWa('veja https://chat.whatsapp.com/x').includes('removido'));
// Sem lançamento: pergunta se quer falar com a equipe; não escala por conta própria.
assert.match(textoTriagemEquipe({ dossie: {} }), /PERGUNTE \(uma vez\)/);
assert.match(textoTriagemEquipe({ dossie: {}, lancamentoVigente: true }), /GRUPO/);
console.log('ok — grupo sem "[link removido]"; equipe só com o sim');
