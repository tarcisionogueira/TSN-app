// Áudio do WhatsApp → texto para a IA (11/12). Sem rede: Meta e Gemini simulados.
import assert from 'node:assert/strict';
process.env.GEMINI_API_KEY = 'teste'; process.env.WA_TOKEN = 'teste';
const { transcreverAudiosPendentes, textoDoAudio, ehAudio } = await import('../../api/_wa-audio.js');
const { lerEntregaWa } = await import('../../api/whatsapp-webhook.js');

assert.equal(textoDoAudio('  quero saber   do leilão em Feira '), '[áudio] quero saber do leilão em Feira');
assert.equal(textoDoAudio('(sem fala)'), null);
assert.equal(textoDoAudio(''), null);
assert.ok(ehAudio('audio') && ehAudio('audioMessage') && !ehAudio('image'));

// Webhook oficial guarda o id do áudio.
const { mensagens } = lerEntregaWa({ entry: [{ changes: [{ field: 'messages', value: { contacts: [{ wa_id: '5575999991234' }], messages: [
  { from: '5575999991234', id: 'wamid.a', timestamp: '1765400000', type: 'audio', audio: { id: 'AUD1', mime_type: 'audio/ogg; codecs=opus', voice: true } },
] } }] }] });
assert.deepEqual(mensagens[0].midia, { id: 'AUD1', mime: 'audio/ogg; codecs=opus', nome: null });
assert.equal(mensagens[0].texto, '[áudio]');

// Transcrição: Meta devolve a URL, o download devolve bytes, o Gemini devolve o texto.
let respostaGemini = { candidates: [{ content: { parts: [{ text: 'Oi, quero entender como funciona o parcelamento.' }] } }], usageMetadata: {} };
let geminiStatus = 200;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('graph.facebook.com')) return new Response(JSON.stringify({ url: 'https://lookaside.fbsbx.com/x', mime_type: 'audio/ogg' }), { status: 200 });
  if (u.includes('lookaside')) return new Response(new Uint8Array(20000), { status: 200 }); // nota de voz de ~10 s (abaixo de 5 KB é "sem fala", 12/12)
  if (u.includes('generativelanguage')) return new Response(JSON.stringify(respostaGemini), { status: geminiStatus });
  return new Response('[]', { status: 200 }); // registro de uso
};
const gravados = [];
const patch = async (id, c) => { gravados.push([id, c]); };

const lista = [{ id: 1, tipo: 'audio', texto: '[áudio]', midia: { id: 'AUD1', mime: 'audio/ogg' } }, { id: 2, tipo: 'text', texto: 'oi' }];
let r = await transcreverAudiosPendentes(lista, { patch });
assert.equal(r.transcritos, 1);
assert.equal(lista[0].texto, '[áudio] Oi, quero entender como funciona o parcelamento.');
assert.equal(gravados[0][1].midia_destino, 'transcrito');
assert.ok(gravados[0][1].midia_arquivado_em);
assert.ok(lista[0].midia_arquivado_em, 'a lista da rodada também sabe que já foi transcrito');

// Falha do Gemini: o texto continua [áudio] (nunca inventa), e a falha fica registrada para não repetir.
geminiStatus = 503; gravados.length = 0;
const l2 = [{ id: 3, tipo: 'audioMessage', texto: '[áudio]', midia: { id: 'AUD2' } }];
r = await transcreverAudiosPendentes(l2, { patch });
assert.equal(r.falhas, 1);
assert.equal(l2[0].texto, '[áudio]');
assert.match(gravados[0][1].midia_destino, /^transcrição falhou: Gemini HTTP 503/);
assert.equal(gravados[0][1].texto, undefined);

// Áudio sem fala (12/12): vira o marcador [áudio sem fala] — a IA diz que veio sem som e segue a conversa.
geminiStatus = 200; respostaGemini = { candidates: [{ content: { parts: [{ text: '(sem fala)' }] } }] }; gravados.length = 0;
const l3 = [{ id: 4, tipo: 'audio', texto: '[áudio]', midia: { id: 'AUD3' } }];
await transcreverAudiosPendentes(l3, { patch });
assert.equal(l3[0].texto, '[áudio sem fala]');
assert.equal(gravados[0][1].texto, '[áudio sem fala]');
assert.equal(gravados[0][1].midia_destino, 'áudio sem fala compreensível');

// O pedido ao Gemini leva o vocabulário (BidPro saía "Bipra").
let corpoEnviado = '';
globalThis.fetch = async (url, op) => { if (String(url).includes('generativelanguage')) { corpoEnviado = op.body; return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'ok' }] } }] }), { status: 200 }); } return new Response('[]', { status: 200 }); };
const { transcreverBytes } = await import('../../api/_wa-audio.js');
await transcreverBytes(new Uint8Array(20000), 'audio/ogg'); // abaixo de 5 KB nem chama a IA (12/12)
assert.match(corpoEnviado, /BidPro/); assert.match(corpoEnviado, /arrematação/);

console.log('✅ wa-audio: webhook guarda o áudio, transcrição entra no texto, falha e silêncio não inventam conteúdo — ok');
