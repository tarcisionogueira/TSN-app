// 23/12 (dono): a conversa não pode morrer numa afirmação, e "digitando" aparece enquanto a resposta não vem.
import assert from 'node:assert/strict';
import { semProximoPasso, soAPergunta, soFechou, semInterrogatorio } from '../../api/_wa-fluxo.js';
import { mostrarDigitando } from '../../api/_whatsapp-envio.js';
import { limparTextoAgenda, textoAgendaParaIa, textoReuniaoMarcada } from '../../api/_wa-agenda.js';

const morta = 'Com certeza. Os descontos em leilão costumam impressionar bastante quando a gente olha os números de perto.';
assert.equal(semProximoPasso({ resposta: morta, falas: ['Interessante'] }), true, 'o caso do teste');
assert.equal(semProximoPasso({ resposta: `${morta} Quer ver um?`, falas: ['Interessante'] }), false);
assert.equal(semProximoPasso({ resposta: 'Veja: https://www.bidprobrasil.com.br', falas: ['ok'] }), false);
assert.equal(semProximoPasso({ resposta: morta, falas: ['Interessante'], entrega: true }), false);
for (const f of ['Obrigado!', 'Não', 'agora não', 'vou pensar', 'depois eu vejo', 'não tenho interesse', 'até mais']) assert.equal(semProximoPasso({ resposta: 'Combinado.', falas: [f] }), false, f);
assert.equal(semProximoPasso({ resposta: 'Certo.', falas: ['Não tenho bairro de preferência'] }), false, 'começa com não: na dúvida, não insiste');
assert.equal(semProximoPasso({ resposta: '' }), false);
assert.equal(soAPergunta('Legal!\nVocê quer morar, alugar ou revender?\n[[DOSSIE: x=1]]'), 'Você quer morar, alugar ou revender?');
assert.equal(soAPergunta('Sem pergunta.'), ''); assert.equal(soAPergunta('Topa por R$ 5.000?'), '');

let corpo; const ok = async (u, o) => { corpo = JSON.parse(o.body); return { ok: true }; };
assert.equal(await mostrarDigitando('wamid.X', { token: 't', phoneId: '1', fetchImpl: ok }), true);
assert.deepEqual(corpo, { messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.X', typing_indicator: { type: 'text' } });
assert.equal(await mostrarDigitando(null, { token: 't', phoneId: '1', fetchImpl: () => assert.fail('sem id não chama') }), false);
assert.equal(await mostrarDigitando('wamid.X', { token: 't', phoneId: '1', fetchImpl: async () => { throw new Error('rede'); } }), false, 'nunca derruba a resposta');

const PREF = 'Prefere que a gente te ligue por aqui ou uma reunião por vídeo com alguém da nossa equipe?';
assert.ok(!textoAgendaParaIa({ livres: [] }).includes(PREF), '24/12 (dono): não oferece ligação');
for (const estrito of [true, false]) assert.equal(limparTextoAgenda(PREF, null, { estrito }).texto, PREF, 'a pergunta não é cortada pela trava de horário');
// 23/12 (Luzia): reunião marcada pelo site e a IA seguiu com a triagem.
for (const f of ['Ok', 'Obrg', 'Ate', 'Sim, obrg', 'até segunda!', '👍']) assert.ok(soFechou(f), f);
for (const f of ['Poço artesiano', 'Seu nome e Tarcisio?', 'Preferência chacara', 'ate que horas?', 'quero cancelar', '']) assert.ok(!soFechou(f), f);
assert.equal(semInterrogatorio('Poço é um ótimo detalhe, Luzia.\n\nVocê tem pressa ou está estudando com calma?'), 'Poço é um ótimo detalhe, Luzia.');
assert.equal(semInterrogatorio('Você já deu lance antes?'), '');
assert.equal(semInterrogatorio('Veja https://x.com/a?b=1 aqui.'), 'Veja https://x.com/a?b=1 aqui.');
const rm = textoReuniaoMarcada({ inicio: '2026-12-28T12:00:00Z' }, Date.parse('2026-12-23T22:00:00Z'));
assert.match(rm, /9h/); assert.match(rm, /NÃO faça pergunta/); assert.equal(textoReuniaoMarcada(null), '');
console.log('ok — próximo passo, digitando e preferência de contato');
