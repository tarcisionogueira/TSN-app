// 29/12: "meu imóvel" do anúncio não é imóvel dela; conversa com o especialista é só por vídeo. Frases reais do Fred. Sem rede.
import assert from 'node:assert/strict';
import { semImovelDela, semPresencial, esperaElaEscolher, SO_POR_VIDEO, SOBRE_VISITA } from '../../api/_wa-mal-entendido.js';
const A = ['Oi! Quero a assessoria para arrematar meu imóvel.'];
const RUIM = /já é seu|seu imóvel|vender ou manter|(?:fica|está) o imóvel|ele (?:fica|está)/i;
for (const t of [
  'Oi de novo! Você quer a Assessoria para arrematar um imóvel que já é seu, então o ponto é a equipe conduzir a compra junto com você, do edital até a posse. Em qual cidade ou região fica o imóvel que você pretende arrematar?',
  'Oi de novo! Você disse que quer a Assessoria pra arrematar o seu imóvel, então vou direto ao ponto: em qual cidade ou região fica o imóvel que você quer arrematar?',
  'Você comentou que quer arrematar seu imóvel. Pra eu ver se a Assessoria encaixa no seu caso, me diz só em qual cidade ou região ele fica?',
  'Oi de novo! Você falou em arrematar o seu imóvel, então vale entender primeiro em qual cidade ele está e se a ideia é vender ou manter, porque isso muda bastante o caminho. Em qual cidade ele fica?',
]) { const r = semImovelDela(t, A); assert.doesNotMatch(r, RUIM, r); assert.match(r, /cidade ou região você procura o imóvel\?/, r); }
const certa = 'Em qual cidade ou região você procura?'; assert.equal(semImovelDela(certa, A), certa);
// Quem fala mesmo do próprio imóvel, ou não veio pelo anúncio, fica como estava.
const dono = 'Em qual cidade ou região fica o imóvel que você quer arrematar?';
for (const falas of [['quero ajuda'], [...A, 'meu imóvel foi penhorado e vai a leilão'], [...A, 'o banco tomou minha casa'], ['Quero a assessoria para arrematar meu imóvel. O banco vai tomar']]) assert.equal(semImovelDela(dono, falas), dono);

// Carmen, com as mensagens dela.
const erro = 'Entendo, Carmen. Como ver as casas pessoalmente é uma parte que o especialista consegue conduzir com você, vale perguntar a ele na conversa.\n\nPode ver os horários com calma e me avisar qual prefere.';
let r = semPresencial(erro, ['Vou ver aqui já te falo', 'Porque não pode ser pessoalmente', 'A conversa']);
assert.ok(r.startsWith(SO_POR_VIDEO)); assert.doesNotMatch(r, /pessoalmente|conduzir/); assert.match(r, /me avisar qual prefere/);
r = semPresencial('A partir de fevereiro, também pode ser presencial em Barueri. Qual horário você prefere?', ['ok']); assert.doesNotMatch(r, /Barueri/); assert.match(r, /somente por vídeo/); assert.match(r, /Qual horário/);
// 01/01: primeira resposta a quem não perguntou de encontro não abre com a regra do vídeo.
r = semPresencial('Aqui é o Fred, assistente virtual do BidPro. A equipe acompanha você presencialmente na posse.\n\nVocê pensa em morar ou investir?', ['Quero detalhes da assessoria em Brusque']); assert.ok(r.startsWith('Aqui é o Fred')); assert.doesNotMatch(r, /vídeo|presencial/);
r = semPresencial('Claro! Você tem R$ 100 mil?', ['dá para ir ver as casas pessoalmente?']); assert.ok(r.startsWith(SOBRE_VISITA));
for (const [t, f] of [['A conversa é somente por vídeo, pelo celular.', ['pode ser presencial?']], ['Não temos atendimento presencial, a reunião é por vídeo.', ['é presencial?']], ['Qual é o seu objetivo?', ['Santos']]]) assert.equal(semPresencial(t, f), t);
assert.match(semImovelDela('Me conta em qual cidade ele está e o objetivo.', A), /cidade ou região você procura o imóvel e o objetivo/);
assert.match(semPresencial('Certo, por vídeo.\n[[DOSSIE: observacao=queria presencial]]', ['ok']), /DOSSIE/);
for (const t of ['Quando quiser marcar, é só me dizer o dia e a hora por aqui.', 'Combinado, Carmen. Quando decidir, é só me falar qual deles fica melhor.', 'Perfeito, Carmen. Quando escolher, me fala o dia e a hora por aqui que eu marco.']) assert.ok(esperaElaEscolher(t), t);
for (const t of ['Qual fica melhor para você?', 'Quando quiser marcar, me diga. Prefere manhã?', 'Entendi, casa em Santos.', null]) assert.ok(!esperaElaEscolher(t));
// Ponta a ponta: a trava está ligada na resposta do WhatsApp e não toca em cliente com plano.
let fala = ''; globalThis.fetch = async () => new Response(JSON.stringify({ content: [{ type: 'text', text: fala }] }), { status: 200, headers: { 'content-type': 'application/json' } });
const { responderSuporte } = await import('../../api/chat-suporte.js');
const rodar = (completo) => responderSuporte({ mensagens: [{ autor_tipo: 'cliente', conteudo: A[0] }], memoria: 'x', canal: 'whatsapp', apiKey: 'x', completo });
fala = 'Que bom! Em qual cidade ou região fica o imóvel que você quer arrematar?';
assert.match((await rodar(false)).resposta, /você procura o imóvel\?/); assert.match((await rodar(true)).resposta, /fica o imóvel/);
console.log('✓ mal-entendidos do Fred: imóvel dela e presencial');
