// Vaga na palestra sem e-mail (12/12, dono: "o principal é ter o telefone e o nome; o e-mail é um complemento").
// Caso real: a pessoa deu o nome, disse "não sei de cabeça" o e-mail, e a IA insistia — sem convite ao grupo.
import assert from 'node:assert/strict';
import { emailTravado, momentoDoGrupo } from '../../api/whatsapp-responder.js';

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
assert.match(momentoDoGrupo({ conv: {}, perfil: {}, falasPessoa: 3, grupo }).texto, /NA PALESTRA será feita uma oferta especial/);
assert.equal(momentoDoGrupo({ conv: {}, perfil: {}, falasPessoa: 1, grupo }).pronto, false, '1 fala: mais uma pergunta antes');
assert.equal(momentoDoGrupo({ conv: { grupo_convidado_em: '2026-12-11', grupo_convidado_link: grupo.link }, grupo, semEmail: true }).pronto, false, 'já convidada: não repete');
console.log('grupo-sem-email: ok');

// 30/12 (dono): e-mail é opcional; nada de "para concluir a inscrição".
{
  const { emailOpcional } = await import('../../api/_wa-fluxo.js');
  const r = emailOpcional('Pode entrar por aqui.\n\nMe passa seu e-mail para eu concluir a inscrição? Ele serve para o aviso.');
  assert.match(r, /É opcional, a sua vaga já está guardada/); assert.doesNotMatch(r, /concluir/);
  assert.equal(emailOpcional('Para registrar a sua vaga, qual é o seu nome?'), 'Como posso te chamar?');
  assert.equal(emailOpcional('Me passa o seu e-mail para o convite da reunião?'), 'Me passa o seu e-mail para o convite da reunião?');
}

// 30/12 (dono): "já vou te colocar no grupo" é falso; quem entra é a pessoa, pelo link.
{
  const { entraPeloLink } = await import('../../api/_wa-fluxo.js');
  assert.equal(entraPeloLink('Vaga guardada. Já vou te colocar no grupo: é por lá que saem os avisos.'), 'Vaga guardada. Entre no grupo pelo link abaixo: é por lá que saem os avisos.');
  assert.equal(entraPeloLink('Vou adicionar você no nosso grupo, onde sai o link da sala.'), 'Entre no grupo pelo link abaixo, onde sai o link da sala.');
  assert.equal(entraPeloLink('Posso te incluir no grupo?'), 'Entre no grupo pelo link abaixo.');
  assert.equal(entraPeloLink('Para isso, vou te colocar no grupo.'), 'Para isso, entre no grupo pelo link abaixo.');
  for (const s of ['O link da sala sai no grupo. Quer entrar?', 'A equipe te coloca em contato com o especialista.']) assert.equal(entraPeloLink(s), s);
}
