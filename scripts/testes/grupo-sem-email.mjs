// Vaga na palestra sem e-mail (12/12, dono: "o principal é ter o telefone e o nome; o e-mail é um complemento").
// Caso real: a pessoa deu o nome, disse "não sei de cabeça" o e-mail, e a IA insistia — sem convite ao grupo.
import assert from 'node:assert/strict';
import { emailTravado, momentoDoGrupo, vagaSemEmail, textoVagaSemEmail, textoConviteGrupo } from '../../api/whatsapp-responder.js';

const conversa = [
  { autor: 'pessoa', texto: 'Oi! Quero garantir minha vaga na palestra de terça.' },
  { autor: 'ia', texto: 'Perfeito! É só me confirmar seu nome completo e seu melhor e-mail.' },
  { autor: 'pessoa', texto: 'Maria da Silva' },
  { autor: 'ia', texto: 'Agora me passa só o seu melhor e-mail.' },
  { autor: 'pessoa', texto: '[áudio] Não sei, de cabeça.' },
];
assert.equal(emailTravado(conversa), true, 'pediu a vaga, a IA pediu o e-mail e ela respondeu sem e-mail');
assert.equal(emailTravado(conversa.slice(0, 2)), false, 'ainda não respondeu ao pedido: espera');
assert.equal(emailTravado([...conversa, { autor: 'pessoa', texto: 'achei: maria@gmail.com' }]), false, 'mandou o e-mail: inscreve');
assert.equal(emailTravado([{ autor: 'pessoa', texto: 'quero ver imóveis em Barueri' }, { autor: 'ia', texto: 'me passa seu e-mail para criar a conta?' }, { autor: 'pessoa', texto: 'depois' }]), false, 'sem pedido de vaga não mexe no momento do grupo');

const grupo = { titulo: 'PPA7D', link: 'https://chat.whatsapp.com/x', data: new Date(Date.now() + 4 * 86400000).toISOString() };
const m = momentoDoGrupo({ conv: {}, perfil: {}, falasPessoa: 3, grupo, semEmail: true });
assert.equal(m.pronto, true, 'sem e-mail: convida agora');
assert.match(m.texto, /NÃO insista no e-mail/);
assert.match(m.texto, /cidade/, 'e continua o dossiê');
// 13/12 (dono): depois de algumas perguntas convida, com a condição especial — não espera o dossiê inteiro.
assert.equal(momentoDoGrupo({ conv: {}, perfil: {}, falasPessoa: 3, grupo }).pronto, true, '3 falas: convida');
assert.match(momentoDoGrupo({ conv: {}, perfil: {}, falasPessoa: 3, grupo }).texto, /condição especial/);
assert.equal(momentoDoGrupo({ conv: {}, perfil: {}, falasPessoa: 1, grupo }).pronto, false, '1 fala: mais uma pergunta antes');
assert.equal(momentoDoGrupo({ conv: { grupo_convidado_em: '2026-12-11', grupo_convidado_link: grupo.link }, grupo, semEmail: true }).pronto, false, 'já convidada: não repete');
// Calada depois do pedido de e-mail: a despedida por silêncio vira convite ao grupo.
assert.equal(vagaSemEmail(conversa.slice(0, 2)), true, 'pediu a vaga e calou no e-mail');
assert.equal(vagaSemEmail(conversa), true, '"não sei" também');
assert.equal(vagaSemEmail([...conversa, { autor: 'pessoa', texto: 'maria@gmail.com' }]), false, 'mandou e-mail: despedida normal');
assert.equal(vagaSemEmail([{ autor: 'pessoa', texto: 'oi' }, { autor: 'ia', texto: 'me passa seu e-mail?' }]), false, 'sem pedido de vaga: despedida normal');
const t = textoVagaSemEmail('MARIA silva', grupo);
assert.match(t, /^Maria, sua vaga fica guardada/);
assert.ok(t.includes(grupo.link), 'o link vai na mensagem');
assert.match(textoVagaSemEmail('🫡', grupo), /^Sua vaga/, 'nome que não é nome não entra');
console.log('grupo-sem-email: ok');
// Despedida por silêncio de quem nunca foi convidado vira convite com a condição especial.
assert.match(textoConviteGrupo('maria silva', grupo), /^Maria, antes.*condição especial.*chat\.whatsapp\.com\/x/s);
