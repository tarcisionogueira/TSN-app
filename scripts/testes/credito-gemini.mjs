// Crédito do Gemini acabou (24/12, Wyron e Sidney): a IA não diz "sem som", o painel mostra o motivo e o dono é avisado uma vez.
import assert from 'node:assert/strict';
process.env.GEMINI_API_KEY = 'teste'; process.env.SUPABASE_URL = 'https://sb.teste'; process.env.SUPABASE_SERVICE_KEY = 'teste';
const { semCreditoGemini, motivoLegivel } = await import('../../api/_credito-gemini.js');
const { audioParaIa, corrigirSemSom, AUDIO_NAO_ABERTO, AUDIO_SEM_FALA, transcreverBytes } = await import('../../api/_wa-audio.js');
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

// Motivo no painel
const cru = 'transcrição falhou: Gemini HTTP 402: {\n "error": { "code": 402, "message": "Your ';
assert.match(motivoLegivel(cru), /crédito do Gemini acabou/);
assert.match(motivoLegivel('Gemini HTTP 429: x'), /limite de uso/);
assert.match(motivoLegivel('Gemini HTTP 503: x'), /fora do ar/);
assert.equal(motivoLegivel('áudio curto demais'), 'áudio curto demais');
assert.equal(motivoLegivel(''), '');
assert.ok(semCreditoGemini(402) && semCreditoGemini(429, 'Your prepayment credits are depleted') && !semCreditoGemini(429, 'quota') && !semCreditoGemini(503));

// Aviso: 503 não avisa; 402 avisa uma vez, qualquer que seja o caminho
let status = 503; const alertas = [];
globalThis.fetch = async (url, op) => {
  const u = String(url);
  if (u.includes('generativelanguage')) return new Response('{"error":{"message":"Your prepayment credits are depleted"}}'.replace(status === 503 ? 'Your prepayment credits are depleted' : '§', 'fora'), { status });
  if (u.includes('alerta_registrar')) { alertas.push(JSON.parse(op.body)); return new Response(JSON.stringify({ id: 1, emailar: false }), { status: 200 }); }
  return new Response('[]', { status: 200 });
};
await assert.rejects(transcreverBytes(Buffer.alloc(20000)), /HTTP 503/);
assert.equal(alertas.length, 0, 'Gemini fora do ar não é falta de crédito');
status = 402;
await assert.rejects(transcreverBytes(Buffer.alloc(20000)), /HTTP 402/);
assert.equal(await geminiFetch({ body: JSON.stringify({ messages: [{ role: 'user', content: 'oi' }] }) }), null);
assert.equal(alertas.length, 1, 'uma recusa atrás da outra = um aviso');
assert.equal(alertas[0].p_nivel, 'critico');
assert.equal(alertas[0].p_chave, 'health:Gemini — crédito', 'mesma chave do health-check, que fecha o alerta');
console.log('credito-gemini: ok');
