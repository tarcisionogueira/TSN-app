// Inscrever pelo WhatsApp (14/12, dono: "só em ter nome, e-mail e telefone já pode perguntar se tem interesse na
// palestra; ela confirmando, já sinaliza como inscrito, avisa e complementa a coleta do dossiê"). Caso Felipe: 14
// mensagens, nome e telefone, e nenhuma inscrição — a IA só inscrevia quem chegava falando da palestra.
import assert from 'node:assert/strict';
import { textoInscricaoPalestra } from '../../api/whatsapp-responder.js';

const lanc = { titulo: 'Como ficar pronto para arrematar em 7 dias', curto: 'terça-feira, 15/12, às 20h' };

assert.equal(textoInscricaoPalestra({ lanc: null }), '', 'sem palestra futura, nenhum bloco');

const comEmail = textoInscricaoPalestra({ lanc, inscrito: false, email: 'a@b.com', nome: 'Felipe' });
assert.match(comEmail, /PERGUNTE se ela tem interesse/);
assert.match(comEmail, /\[\[PALESTRA: nome=<nome>; email=<email>\]\]/);
assert.match(comEmail, /a@b\.com/);
assert.match(comEmail, /siga o dossiê com UMA pergunta/, 'inscreve e segue o dossiê na mesma resposta');
assert.match(comEmail, /vale mesmo na fase CONHECER/, 'a palestra grátis não é barrada pela trava de oferta');

const semEmail = textoInscricaoPalestra({ lanc, inscrito: false, email: null, nome: 'Felipe' });
assert.match(semEmail, /faltam o e-mail/);
assert.doesNotMatch(semEmail, /o nome e o e-mail/, 'nome conhecido não é pedido de novo');
assert.match(semEmail, /não peça de novo/, 'e-mail é pedido uma vez só');
assert.match(textoInscricaoPalestra({ lanc, inscrito: false, email: null, nome: '' }), /o nome e o e-mail/);

const ja = textoInscricaoPalestra({ lanc, inscrito: true, email: null, nome: 'Junior' });
assert.match(ja, /JÁ está inscrita/);
assert.match(ja, /Não pergunte de novo/);

assert.match(textoInscricaoPalestra({ lanc, inscrito: null }), /não consegui confirmar/, 'leitura falhou ≠ não inscrita');

console.log('inscricao-palestra-wa: ok');
