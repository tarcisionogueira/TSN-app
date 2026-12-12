// Áudio de < 2 s não vai ao Gemini (12/12): 2 KB voltou transcrito como "BidPro Brasil" — alucinação do vocabulário.
import assert from 'node:assert/strict';
import { transcreverBytes, textoDoAudio, curtoDemais } from '../../api/_wa-audio.js';

delete process.env.GEMINI_API_KEY; // se chegasse ao Gemini, lançaria "GEMINI_API_KEY ausente"
assert.equal(curtoDemais(Buffer.alloc(2048)), true);
assert.equal(curtoDemais(Buffer.alloc(20000)), false);
assert.equal(textoDoAudio(await transcreverBytes(Buffer.alloc(2048))), null, 'curto demais = sem fala, sem chamar a IA');
await assert.rejects(transcreverBytes(Buffer.alloc(20000)), /GEMINI_API_KEY ausente/, 'áudio de verdade segue para a transcrição');
console.log('audio-curto-nao-transcreve: ok');
