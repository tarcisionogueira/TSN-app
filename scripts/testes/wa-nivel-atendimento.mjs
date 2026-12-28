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
// 15/12: não oferece atendente; leva para a plataforma.
assert.match(textoTriagemEquipe({ dossie: {} }), /NÃO ofereça atendente/);
assert.match(textoTriagemEquipe({ dossie: {}, lancamentoVigente: true }), /GRUPO/);
console.log('ok — grupo sem "[link removido]"; sem repasse para a equipe');

// 21/12 (dono): imóvel com link só para plano que inclua imóveis; gratuito monta o dossiê e vai ao Pro/palestra.
const { podeReceberImoveis, textoImoveisSemPlano, textoComoChamar } = await import('../../api/whatsapp-responder.js');
for (const role of ['top2', 'assessorado', 'combo', 'admin']) assert.ok(podeReceberImoveis({ role }), role);
for (const p of [null, { role: 'explorador' }, { role: 'veiculos' }]) assert.ok(!podeReceberImoveis(p), JSON.stringify(p));
assert.match(textoImoveisSemPlano(), /NÃO mande imóvel/); assert.match(textoImoveisSemPlano(), /OFERTA: investidor_pro/);
assert.match(textoImoveisSemPlano({ grupo: { link: 'x' } }), /palestra/);
const basico = textoNivelAtendimento({ role: 'explorador' });
assert.ok(!/link aberto/.test(basico)); assert.match(basico, /IMÓVEL é só do plano pago: não sugira, busque, conte nem descreva/);
console.log('ok — imóveis com link só para pagante; gratuito recebe só o direcionamento');

// 21/12 (dono): perfil "Deus é maior", ".", emoji → a IA pergunta como prefere ser chamada, uma vez.
assert.match(textoComoChamar({ conv: { nome: 'Deus é maior 🙌' } }), /como você prefere que eu te chame/);
assert.match(textoComoChamar({ conv: { nome: 'Marcelo Souza' } }), /posso te chamar de Marcelo/);
assert.match(textoComoChamar({ conv: { nome: '.', nome_tratamento: 'ju' } }), /chamada de Ju/);
const ja = textoComoChamar({ conv: { nome: '🫡' }, mensagens: [{ autor_tipo: 'ia', conteudo: 'Como você prefere que eu te chame?' }] });
assert.match(ja, /NÃO pergunte de novo/); assert.match(ja, /não use nome nenhum/);
assert.match(textoComoChamar({ perfil: { nome: 'Neuma Nogueira' }, conv: { nome: 'x' } }), /chame de Neuma/);
console.log('ok — como chamar: pergunta uma vez, nome pedido vence o do perfil');
