// Sem crédito no Gemini: a IA não diz "sem som", SEMPRE pede por escrito (dono, 26/12), o painel mostra o motivo e ninguém é avisado no celular.
import assert from 'node:assert/strict';
process.env.GEMINI_API_KEY = 'teste'; process.env.SUPABASE_URL = 'https://sb.teste'; process.env.SUPABASE_SERVICE_KEY = 'teste';
const { semCreditoGemini, motivoLegivel } = await import('../../api/_credito-gemini.js');
const { audioParaIa, corrigirSemSom, pedirPorEscrito, AUDIO_NAO_ABERTO, AUDIO_SEM_FALA, transcreverBytes } = await import('../../api/_wa-audio.js');
const { geminiFetch } = await import('../../api/_gemini.js');

// Fala da IA
assert.equal(audioParaIa('[áudio]'), AUDIO_NAO_ABERTO);
assert.equal(audioParaIa('[áudio] quero uma casa'), '[áudio] quero uma casa');
assert.equal(audioParaIa(AUDIO_SEM_FALA), AUDIO_SEM_FALA);
assert.equal(corrigirSemSom('Oi Wyron, seu áudio chegou sem som aqui. Pode escrever?', ['[áudio]']), 'Oi Wyron, não consegui abrir o seu áudio aqui. Pode escrever?');
assert.equal(corrigirSemSom('Desculpa, seu áudio chegou sem som aqui 😊', ['[áudio]']), 'Desculpa, não consegui abrir o seu áudio aqui 😊');
assert.equal(corrigirSemSom('Seu áudio veio mudo. Me conta?', ['oi', '[áudio]']), 'Não consegui abrir o seu áudio aqui. Me conta?');
const verdade = 'Seu áudio chegou sem som aqui.';
assert.equal(corrigirSemSom(verdade, [AUDIO_SEM_FALA]), verdade, 'silêncio de verdade: a frase vale');
assert.equal(corrigirSemSom(verdade, ['[áudio] oi']), verdade);

// Pedido por escrito garantido pelo código
assert.match(pedirPorEscrito('Em qual cidade você procura?', ['[áudio]']), /por escrito, por favor\?\n\nEm qual cidade/);
assert.match(pedirPorEscrito('', ['oi', '[áudio]']), /por escrito/);
const jaPede = 'Não consegui abrir o áudio. Pode escrever?';
assert.equal(pedirPorEscrito(jaPede, ['[áudio]']), jaPede, 'não pede duas vezes');
assert.equal(pedirPorEscrito('Em qual cidade?', ['[áudio] quero uma casa']), 'Em qual cidade?', 'crédito de volta: áudio transcrito segue normal');
assert.equal(pedirPorEscrito('Em qual cidade?', [AUDIO_SEM_FALA]), 'Em qual cidade?');

// Motivo no painel
const cru = 'transcrição falhou: Gemini HTTP 402: {\n "error": { "code": 402, "message": "Your ';
assert.match(motivoLegivel(cru), /em pausa/);
assert.match(motivoLegivel('Gemini HTTP 429: x'), /limite de uso/);
assert.match(motivoLegivel('Gemini HTTP 503: x'), /fora do ar/);
assert.equal(motivoLegivel('áudio curto demais'), 'áudio curto demais');
assert.equal(motivoLegivel(''), '');
assert.ok(semCreditoGemini(402) && semCreditoGemini(429, 'Your prepayment credits are depleted') && !semCreditoGemini(429, 'quota') && !semCreditoGemini(503));

// Pausa decidida: nenhuma recusa vira alerta
let status = 503; const alertas = [];
globalThis.fetch = async (url, op) => {
  const u = String(url);
  if (u.includes('generativelanguage')) return new Response('{"error":{"message":"Your prepayment credits are depleted"}}'.replace(status === 503 ? 'Your prepayment credits are depleted' : '§', 'fora'), { status });
  if (u.includes('alerta_registrar')) { alertas.push(JSON.parse(op.body)); return new Response(JSON.stringify({ id: 1, emailar: false }), { status: 200 }); }
  return new Response('[]', { status: 200 });
};
await assert.rejects(transcreverBytes(Buffer.alloc(20000)), /HTTP 503/);
status = 402;
await assert.rejects(transcreverBytes(Buffer.alloc(20000)), /HTTP 402/);
assert.equal(await geminiFetch({ body: JSON.stringify({ messages: [{ role: 'user', content: 'oi' }] }) }), null);
assert.equal(alertas.length, 0, 'sem crédito não toca o celular');
console.log('credito-gemini: ok');
