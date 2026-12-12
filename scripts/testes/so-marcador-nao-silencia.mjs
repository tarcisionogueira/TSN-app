// 12/12 (Roneì e Silvia): a IA respondeu só "[[PALESTRA: …]]" ao e-mail; o texto vazio fazia o responder sair
// antes de inscrever, e a pessoa ficava sem resposta. Com ação pendente, sai uma frase curta.
import assert from 'node:assert/strict';
import { fraseSoMarcador } from '../../api/whatsapp-responder.js';

assert.equal(fraseSoMarcador({ resposta: '', conta: { email: 'a@b.com', palestra: true } }, 'Roneì César'), 'Recebi, Roneì! Só um instante que já confirmo aqui.');
assert.equal(fraseSoMarcador({ resposta: '', grupo: true }, '🫡'), 'Combinado!', 'nome que não é nome fica de fora');
assert.match(fraseSoMarcador({ resposta: '', encerrar: true }, 'Silvia Sevilla'), /^Combinado, Silvia!/);
assert.equal(fraseSoMarcador({ resposta: 'Oi' , conta: {} }, 'X'), null, 'já tem texto');
assert.equal(fraseSoMarcador({ resposta: '' }, 'X'), null, 'sem ação: não inventa resposta');
console.log('so-marcador-nao-silencia: ok');
