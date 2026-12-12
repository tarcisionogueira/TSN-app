// Texto + áudio em rajada (12/12, caso do André): a IA espera a pessoa terminar e responde tudo junto; enquanto o
// áudio não foi transcrito, a conversa inteira espera (não só o áudio).
import assert from 'node:assert/strict';
import { esperaRajada, telefonesComAudioPendente, RAJADA_MS } from '../../api/whatsapp-responder.js';
import { AUDIO_SEM_FALA, textoDoAudio } from '../../api/_wa-audio.js';

const t0 = Date.parse('2026-12-12T00:25:37Z');
const texto = { id: 1, telefone: '55', tipo: 'text', criado_em: new Date(t0).toISOString() };
const audio = { id: 2, telefone: '55', tipo: 'audio', midia: { id: 'x' }, midia_arquivado_em: null, criado_em: new Date(t0 + 3000).toISOString() };

assert.equal(esperaRajada([texto], t0 + 1000), RAJADA_MS - 1000, 'texto de 1 s atrás: espera a pessoa terminar');
assert.equal(esperaRajada([texto], t0 + RAJADA_MS + 1), 0, 'passou a rajada: responde já');
assert.equal(esperaRajada([], t0), 0, 'fila vazia não espera');
assert.ok(esperaRajada([texto], t0 - 60000) <= RAJADA_MS, 'nunca espera mais que a rajada');

const seg = telefonesComAudioPendente([texto, audio], t0 + 5000);
assert.ok(seg.has('55'), 'áudio ainda não transcrito segura a conversa (o texto junto)');
assert.equal(telefonesComAudioPendente([texto, { ...audio, midia_arquivado_em: 'x' }], t0 + 5000).size, 0, 'transcrito: libera');
assert.equal(telefonesComAudioPendente([texto, audio], t0 + 4 * 60000).size, 0, 'passou de 3 min: responde assim mesmo');

assert.equal(textoDoAudio('(sem fala)'), null);
assert.equal(AUDIO_SEM_FALA, '[áudio sem fala]', 'marcador que a IA lê para dizer que veio sem som e seguir');
console.log('rajada-texto-e-audio: ok');
