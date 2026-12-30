// Fred reconhece quem já é conhecido (29/12, dono). Sem rede nem IA.
import assert from 'node:assert/strict';
import { jaConversou, falasAnteriores, textoQuemE, naoReconheceu, semDesconhecer } from '../../api/_wa-reconhecer.js';
import { assuntosSabidos } from '../../api/_wa-retomada.js';
import { resumoParaIa } from '../../api/_wa-dossie.js';

const C = (conteudo) => ({ autor_tipo: 'cliente', conteudo }), I = (conteudo) => ({ autor_tipo: 'ia', conteudo });
const ficha = { perfil_investidor: 'revenda', capital_disponivel: 350000, cidades_interesse: [{ cidade: 'Feira de Santana', uf: 'BA' }], perfil_ia: { caminho: 'arrematar' } };
const sabidos = assuntosSabidos(ficha);
// O caso real de 29/12
const ruim = 'Oi! Aqui é o Fred, assistente virtual do BidPro. Que bom que chegou por aqui.\n\nO BidPro ajuda nisso.\n\nO que te chamou atenção: morar, render aluguel ou revender?';
const voltou = [C('Quero para revender'), I('Certo.'), C('Olá! Vim pelo Instagram e quero saber mais sobre leilão de imóveis.')];

assert.equal(jaConversou(voltou), true);
assert.equal(jaConversou([C('Oi')]), false);
assert.equal(jaConversou([I('modelo da campanha'), C('Oi')]), false, 'campanha nossa + 1ª fala dela: apresentar é certo');
assert.equal(naoReconheceu(ruim, { mensagens: voltou, sabidos }).tipo, 'apresentacao');
assert.equal(naoReconheceu(ruim, { mensagens: [C('Olá! Vim pelo Instagram')], sabidos: [] }), null, 'pessoa nova ouve a apresentação');
assert.equal(naoReconheceu(ruim, { mensagens: [C('Olá!')], sabidos }).tipo, 'pergunta', 'cadastrada que escreve pela 1ª vez: pode apresentar, não reperguntar');
assert.equal(naoReconheceu('Sou o Fred, assistente virtual do BidPro.', { mensagens: [...voltou, C('quem é você?')], sabidos }), null);
assert.equal(naoReconheceu('Em qual cidade você procura agora?', { mensagens: [...voltou, C('mudei de ideia sobre a cidade')], sabidos }), null);
assert.equal(naoReconheceu('Continua com a ideia de revender em Feira?', { mensagens: voltou, sabidos }), null);

const limpo = semDesconhecer(ruim, { mensagens: voltou, sabidos });
assert.doesNotMatch(limpo, /Fred|assistente|morar/);
assert.match(limpo, /BidPro ajuda nisso/); assert.match(limpo, /\?$/);
assert.ok(semDesconhecer('Aqui é o Fred, assistente virtual do BidPro.', { mensagens: voltou, sabidos }).length > 10, 'nunca fica vazia');
const link = 'Oi, Caio! Olha:\nhttps://www.bidprobrasil.com.br/#/planos\nFaz sentido?';
assert.equal(semDesconhecer(link, { mensagens: voltou, sabidos }), link, 'resposta certa passa intacta');

assert.ok(!assuntosSabidos({ faixa_capital: '50_150k' }).includes('a reserva'), 'faixa que não prova os 100 mil: pode perguntar');
assert.ok(assuntosSabidos({ faixa_capital: '150_400k' }).includes('a reserva'));

// Bloco
const d = (n) => new Date(Date.now() - n * 864e5).toISOString();
const antigas = [{ autor: 'pessoa', texto: 'Quero comprar uma casa em Feira de Santana', ocorrido_em: d(9) }, { autor: 'ia', texto: 'Certo', ocorrido_em: d(9) }, { autor: 'pessoa', texto: '[imagem]', ocorrido_em: d(9) }];
const hist = [{ autor: 'pessoa', texto: 'Tenho 350 mil para revender', ocorrido_em: d(6) }, { autor: 'ia', texto: 'Combinado', ocorrido_em: d(6) }, { autor: 'pessoa', texto: 'Vim pelo Instagram e quero saber mais', ocorrido_em: d(0) }];
const b = textoQuemE({ perfil: { nome: 'CAIO TESTE', role: 'explorador', created_at: '2026-06-01T12:00:00Z' }, conv: {}, hist, antigas, dossie: ficha, plano: 'Explorador', cursos: ['Pronto para Arrematar'] });
for (const re of [/\(Caio\) desde 01\/06\/2026/, /VOLTANDO/, /350 mil para revender/, /casa em Feira/, /não se apresente/, /a cidade, morar ou investir, a reserva/, /Já tem acesso a: Pronto/]) assert.match(b, re);
assert.doesNotMatch(b, /\[imagem\]/);
assert.equal(textoQuemE({ hist: [hist[2]] }), '', 'desconhecida na 1ª mensagem: sem bloco');
assert.doesNotMatch(textoQuemE({ perfil: { nome: 'Caio' }, hist: [hist[2]] }), /JÁ conversaram/);
assert.equal(falasAnteriores([...antigas, ...antigas]).length, 1, 'fala repetida conta uma vez');

// O que ela disse depois vale mais que o cadastro
const s = resumoParaIa({ capital_disponivel: 120000, perfil_ia: { divergencias: { capital_disponivel: 350000 } } }).sabe.join(' · ');
assert.match(s, /=120000 no cadastro, mas na conversa ela disse 350000/);
// Forma neutra e uma pergunta por vez (29/12)
const { limparSaidaWa, umaPergunta } = await import('../../api/whatsapp-responder.js');
assert.equal(limparSaidaWa('Prefere analisar sozinha ou com a equipe?'), 'Prefere analisar por conta própria ou com a equipe?');
assert.equal(limparSaidaWa('Você não fica sozinho nessa.'), 'Você não fica sem apoio nessa.');
assert.equal(umaPergunta('Pensa em casa ou apartamento? E em qual cidade você quer começar?'), 'Pensa em casa ou apartamento?');
assert.equal(umaPergunta('Oi, tudo bem? Como posso te ajudar?'), 'Oi, tudo bem? Como posso te ajudar?');
console.log('wa-reconhecer: ok');
