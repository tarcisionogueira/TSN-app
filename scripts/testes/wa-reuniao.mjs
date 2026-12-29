// 24/12 (dono): quem não é cliente nunca é repassado à equipe. 27/12 (dono): a reunião é só para quem tem o perfil da Assessoria.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { garantirConviteReuniao, escaladaCabe, destinoDoRepasse, disseRepasse, proximoDaReuniao, textoReuniaoEspecialista } from '../../api/_wa-reuniao.js';
import { ficouDevendo } from '../../api/_wa-fluxo.js';
import { decidirReuniao } from '../../api/_wa-qualificacao.js';
import { textoCampanhaAssessoria } from '../../api/whatsapp-responder.js';
const APTA = decidirReuniao({ cidade: 'Santos/SP', objetivo: 'morar', momento: 'comprar', capital: 200000 }), POBRE = decidirReuniao({ capital: 15000 });
const L = 'https://www.bidprobrasil.com.br/#/agendar'; const e = { escalar: true };
const P = (conteudo) => ({ autor_tipo: 'cliente', conteudo }); const I = (conteudo) => ({ autor_tipo: 'ia', conteudo });

assert.equal(escaladaCabe({ out: { ...e, oferta: 'assessoria' }, falas: ['Sou corretor, só quero entender', 'Ok'] }), false, 'o caso do Sidney');
for (const f of ['Quero falar com o Tarcísio', 'me passa para um atendente', 'leilão é golpe?']) assert.equal(escaladaCabe({ out: e, falas: [f] }), false, f);
assert.equal(escaladaCabe({ out: e, perfil: { role: 'explorador' }, falas: ['oi'] }), false);
for (const f of ['Paguei e não liberou', 'quero reembolso', 'não consigo acessar minha conta', 'quero cancelar a assinatura']) assert.ok(escaladaCabe({ out: e, falas: [f] }), f);
assert.ok(escaladaCabe({ out: { bug: true } })); assert.ok(escaladaCabe({ out: { falhaIa: true } }));
assert.ok(escaladaCabe({ out: e, perfil: { role: 'top2' } })); assert.ok(escaladaCabe({ out: e, reuniao: { id: 1 } }));

const d = (resposta, falas, x = {}) => destinoDoRepasse({ out: { resposta, ...x }, falas });
assert.equal(d('Se for algo que eu não consiga resolver, passo para um especialista da equipe.', ['Quero uma pessoa']), 'reuniao');
assert.equal(d('Acionei a equipe técnica agora.', ['Paguei o curso e não consigo acessar']), 'escalar', 'disse que acionou: aciona mesmo');
assert.equal(d('Acionei a equipe técnica agora.', ['Paguei'], { escalar: true }), 'nada'); assert.equal(d('Oi', ['oi'], { escalar: true }), 'reuniao');
for (const s of ['Quer falar com um dos nossos especialistas?', 'Me passa o seu e-mail para eu liberar o link do agendamento?', 'Vou passar o link para você falar com o especialista.', 'A equipe acompanha você do edital à posse.', 'Um advogado e a equipe do lado.']) assert.ok(!disseRepasse(s), s);
assert.ok(!disseRepasse(proximoDaReuniao([P('oi')], { link: L })));

const g = garantirConviteReuniao; const r0 = 'Com o Investidor Pro você encontra os imóveis.\n\nVocê já trabalha com leilão?';
const cor = g(r0, [P('Não estou procurando imóvel sou corretor de imóveis só quero entender como funciona este tipo de negócio')]);
assert.match(cor, /encontra os imóveis/); assert.match(cor, /Investidor Pro/); assert.match(cor, /Faz sentido para o seu trabalho\?$/); assert.doesNotMatch(cor, /especialista|reuni/); assert.equal((cor.match(/\?/g) || []).length, 1);
const insiste = [P('Quero falar com um atendente'), I('O que você quer resolver?'), P('Quero falar com uma pessoa, não com robô')];
assert.match(g('O que você precisa?', insiste, { qualif: APTA }), /especialistas\?$/); assert.match(g('O que você precisa?', insiste), /Em qual cidade/); assert.match(g('O que você precisa?', insiste, { qualif: POBRE }), /treinamento/);
for (const m of [[P('Quero falar com um atendente')], [P('sou corretor e quero uma casa para morar')], [P('sou corretor'), I('Com o Investidor Pro você encontra os imóveis. Faz sentido?'), P('não')], [P('sou corretor. Quanto custa?')], [P('meu corretor me falou do leilão')]]) assert.equal(g(r0, m), r0, m.at(-1).conteudo);

const passo = (m, qualif = APTA) => proximoDaReuniao(m, { link: L, qualif });
const perg = I(passo([P('oi')])); assert.match(perg.conteudo, /especialistas\?$/);
const mail = I(passo([perg, P('Ok')])); assert.match(mail.conteudo, /e-mail/); assert.doesNotMatch(mail.conteudo, /https/);
assert.ok(passo([perg, P('Ok'), mail, P('a@b.com')]).includes(L)); assert.ok(passo([perg, P('Ok'), mail, P('não uso')]).includes(L), 'não insiste no e-mail');
assert.match(passo([P('oi')], POBRE), /treinamento/); assert.doesNotMatch(passo([P('oi')], POBRE), /especialista/);
assert.doesNotMatch(passo([perg, P('Ok'), mail, P('a@b.com')], POBRE), /https|e-mail/, 'nem com o sim o link sai para quem não tem o perfil');
assert.match(passo([I('O Investidor Pro mostra a viabilidade. Faz sentido para você?'), P('vou pensar')], POBRE), /treinamento/); assert.doesNotMatch(proximoDaReuniao([P('oi')], { link: L }), /especialista/, 'sem saber o perfil não convida');

for (const t of [passo([]), mail.conteudo]) assert.equal(ficouDevendo({ resposta: t }), null);
assert.equal(ficouDevendo({ resposta: 'Deixa eu passar seu contato para eles entrarem em contato com você.' }), 'contato');
assert.equal(ficouDevendo({ resposta: 'Combinado, já passei o seu contato para a equipe.' }), 'contato');
const t = textoReuniaoEspecialista(L); assert.match(t, /corretor/); assert.match(t, /Investidor Pro/); assert.ok(t.includes(L));
assert.ok(!textoReuniaoEspecialista(L, true).includes(L), 'agenda na conversa: sem link');
assert.doesNotMatch(textoCampanhaAssessoria(), /use \[\[OFERTA: assessoria\]\] e \[\[ESCALAR\]\]/);
assert.doesNotMatch(readFileSync(new URL('../../api/chat-suporte.js', import.meta.url), 'utf8').split('whatsapp:')[1], /inclua \[\[OFERTA: produto\]\] e \[\[ESCALAR\]\]/);
console.log('✓ reunião no lugar do repasse');

{
// 29/12: já arrematou e está com problema. A trava tira venda e alarme e oferece a agenda uma vez.
const { garantirAgendaDoArremate: gaa } = await import('../../api/_wa-reuniao.js');
const arr = { arremateProblema: true }, dela = (t) => ({ autor_tipo: 'cliente', conteudo: t }), nossa = (t) => ({ autor_tipo: 'ia', conteudo: t });
const h1 = [dela('Arrematei uma casa e não consigo desocupar')], h2 = [...h1, nossa('Em que cidade fica o imóvel?'), dela('Salvador. Quanto cobram?')];
const ruim = { resposta: 'Imagino o peso disso. O caso pede um advogado logo, porque há prazo correndo.\n\nVocê prefere aprender por conta própria ou ter a equipe junto?' };
const travada = gaa(ruim, h2, { qualif: arr, comAgenda: true });
if (travada.agenda?.acao !== 'oferecer' || /prazo|advogado|aprender|\?/.test(travada.resposta) || !/especialista/.test(travada.resposta)) throw new Error(JSON.stringify(travada));
if (/advogado/.test(gaa({ resposta: 'Depende do caso. Quem avalia isso é um advogado de confiança, e quanto antes você buscar, melhor.' }, h2, { qualif: arr, comAgenda: true }).resposta)) throw new Error('mandou procurar advogado');
if (gaa({ resposta: 'Sinto muito. Em que cidade fica o imóvel?' }, h1, { qualif: arr, comAgenda: true }).agenda) throw new Error('ofereceu antes de perguntar');
if (gaa({ resposta: 'Certo.' }, [...h2, nossa('Tenho estes horários: 1) 10h'), dela('vou ver')], { qualif: arr, comAgenda: true }).agenda) throw new Error('ofereceu duas vezes');
if (gaa(ruim, h2, { qualif: {}, comAgenda: true }) !== ruim) throw new Error('mexeu em quem não arrematou');
if (!/especialistas\?$/.test(gaa(ruim, h2, { qualif: arr }).resposta)) throw new Error('sem agenda deve perguntar');
console.log('✓ arremate com problema: reunião garantida, sem venda nem alarme');
}
