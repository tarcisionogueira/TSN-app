// 15/12 (dono, conversas do dia): quem pede a vaga recebe o grupo na primeira resposta, uma pergunta só, "hoje" no dia,
// nome só quando é nome, uma mensagem só na inscrição, e a IA não entra por cima da equipe.
import assert from 'node:assert/strict';
import { momentoDoGrupo, pediuVaga, textoInscricaoPalestra, juntarConfirmacao, colarGrupo } from '../../api/whatsapp-responder.js';
import { nomeDeTratamento, quandoPerto, tituloCurto, soConfirmou } from '../../api/_wa-nome.js';

const agora = Date.parse('2026-12-15T15:00:00Z');
assert.equal(quandoPerto('2026-12-15T23:00:00Z', agora), 'hoje, às 20h');
assert.equal(quandoPerto('2026-12-16T23:30:00Z', agora), 'amanhã, às 20h30');
assert.equal(quandoPerto('2026-12-20T23:00:00Z', agora), null);
assert.equal(quandoPerto('2026-12-15T12:00:00Z', agora), null, 'já passou');

for (const [n, r] of [['Deus é maior', ''], ['corretor imobiliário', ''], ['jg@x.com', ''], ['🫡', ''], ['BidPro 2', ''], ['MARISA souza', 'Marisa'], ['João', 'João'], ['', '']]) assert.equal(nomeDeTratamento(n), r, n);
assert.equal(tituloCurto('Palestra online e gratuita: Como ficar pronto'), 'Como ficar pronto');

for (const t of ['Ok', 'ok, obrigada!', 'Certinho 👍', '👍', 'tá bom']) assert.ok(soConfirmou(t), t);
for (const t of ['Ok, quanto custa?', 'quero saber mais', 'ok pode me ligar', '', null, '[áudio]']) assert.ok(!soConfirmou(t), String(t));

const grupo = { titulo: 'P', link: 'https://chat.whatsapp.com/G', data: new Date(Date.now() + 5 * 3600e3).toISOString() };
assert.ok(pediuVaga([{ autor: 'pessoa', texto: 'Oi! Quero garantir minha vaga na palestra' }]));
assert.ok(!pediuVaga([{ autor: 'ia', texto: 'sua vaga' }, { autor: 'pessoa', texto: 'oi' }]), 'fala da IA não conta');
assert.equal(momentoDoGrupo({ conv: {}, falasPessoa: 1, grupo, querVaga: true }).pronto, true, 'pediu a vaga: convida na primeira');
assert.match(momentoDoGrupo({ conv: {}, falasPessoa: 1, grupo: { ...grupo, data: '2020-01-01T00:00:00Z' }, querVaga: true }).texto, /JÁ ACONTECEU[\s\S]*NÃO diga que a vaga/, 'evento passou: sem vaga a guardar');
assert.ok(!/link da sala/.test(colarGrupo('Oi.', 'L', true)));

const lanc = { titulo: 'Palestra online e gratuita: Como ficar pronto', curto: 'terça, 15/12, às 20h', data: grupo.data };
const t = textoInscricaoPalestra({ lanc, inscrito: false, nome: 'Ana', querVaga: true });
assert.match(t, /UMA pergunta só: o e-mail/); assert.match(t, /NÃO peça nome completo/); assert.ok(!/gratuita "Palestra/.test(t));
assert.match(textoInscricaoPalestra({ lanc, inscrito: 'grupo', email: 'a@b.com' }), /\[\[PALESTRA: nome=<nome>; email=a@b\.com\]\]/, 'no grupo e mandou o e-mail: inscreve');

const j = juntarConfirmacao('Pronto, vaga garantida.', 'Recebi! Qual é o seu e-mail? Você quer morar ou investir?', grupo.link);
assert.match(j, /^Pronto, vaga garantida\./); assert.equal((j.match(/\?/g) || []).length, 1); assert.match(j, /investir\?$/);
const m = juntarConfirmacao('Pronto.', 'O curso custa R$ 997.', grupo.link, true);
assert.match(m, /R\$ 997/, 'ela perguntou junto: a resposta não se perde'); assert.match(m, /chat\.whatsapp\.com\/G/);
const L = grupo.link;
assert.equal(colarGrupo('Oi!\n\nEntra no grupo:\n\n\n\nQual cidade?', L), `Oi!\n\nEntra no grupo:\n\n${L}\n\nQual cidade?`);
assert.match(colarGrupo('Vaga guardada.\n\nQual é o seu nome?', L), /quem vai participar:\nhttps\S+\n\nQual é o seu nome\?$/);
const { respondeuFaixa, textoEventosParaIa } = await import('../../api/_wa-acervo.js');
const { lerPedidoAcervo } = await import('../../api/_wa-acervo.js');
const duas = lerPedidoAcervo('[[ACERVO: uf=BA; cidade=Salvador,Feira de Santana; tipos=terreno; valor_max=500000]]');
assert.equal(duas.cidade, 'Salvador'); assert.deepEqual(duas.outras_cidades, ['Feira de Santana']);
const uma = lerPedidoAcervo('[[ACERVO: uf=SP; cidade=Santos/SP]]'); assert.equal(uma.cidade, 'Santos'); assert.equal(uma.outras_cidades, undefined);
const perg = { autor_tipo: 'ia', conteudo: 'Faz sentido. Até que valor de imóvel você quer ver?' };
assert.ok(respondeuFaixa([perg, { autor_tipo: 'cliente', conteudo: '150mil a 500 mil' }]));
assert.ok(!respondeuFaixa([perg, { autor_tipo: 'cliente', conteudo: 'não sei ainda' }]));
assert.ok(!respondeuFaixa([perg, { autor_tipo: 'cliente', conteudo: '300 mil' }, { autor_tipo: 'ia', conteudo: 'Separei estes.' }, { autor_tipo: 'cliente', conteudo: 'gostei do 2' }]), 'só vale logo após a pergunta');
const evs = (dia) => textoEventosParaIa({ lancamentos: [{ titulo: 'P', data: '2026-12-15T23:00:00Z', ativo: true }] }, new Date(dia));
assert.match(evs('2026-12-15T15:00:00Z'), /HOJE, às 20h/); assert.ok(!/terça/.test(evs('2026-12-15T15:00:00Z')));
assert.match(evs('2026-12-14T15:00:00Z'), /AMANHÃ, às 20h/); assert.match(evs('2026-12-10T15:00:00Z'), /terça-feira/);
console.log('ok — fluxo da vaga: grupo na primeira resposta, uma pergunta, nome e data certos');
