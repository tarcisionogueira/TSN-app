// 29/12 (dono): 997 → questionou → "se eu conseguir um valor melhor, você fecharia?" → só com o sim sai o valor negociado.
import assert from 'node:assert/strict';
import { etapaNegociacao as etapa, instrucaoNegociacao, garantirNegociacao as garantir, marcosNegociacao, somarNegociacao, PERGUNTA_NEGOCIACAO as Q } from '../../api/_wa-negociacao.js';
const P = (conteudo) => ({ autor_tipo: 'cliente', conteudo }); const I = (conteudo) => ({ autor_tipo: 'ia', conteudo });
const of = I('Nesta turma sai de R$ 1.497 por R$ 997, com os bônus. Quer o link?'), perg = I(`Entendo. ${Q}`);
const LINK = 'https://www.bidprobrasil.com.br/p/curso/x?utm_content=curso_negociado&oferta=XPTO-123';
for (const t of ['Achei caro', 'Tem desconto?', 'Não faz por menos?', 'Consegue melhorar o preço?', 'Na palestra era 397', 'Tá salgado', 'não tenho esse valor agora']) assert.equal(etapa([of, P(t)]), 'perguntar', t);
for (const t of ['Quero sim', 'Quais os bônus?', 'Obrigado']) assert.equal(etapa([of, P(t)]), null, t);
assert.equal(etapa([I('Você quer morar ou alugar?'), P('tá caro imóvel hoje')]), null);          // não falava do preço do treinamento
for (const t of ['Fecharia sim', 'sim', 'Fecho', 'Claro!', 'eu fecharia', 'Fecho sim, dá pra parcelar?']) assert.equal(etapa([of, P('caro'), perg, P(t)]), 'liberar', t);
for (const t of ['Depende', 'Quanto?', 'Não', 'vou pensar', 'sim, mas não agora', 'talvez']) assert.equal(etapa([of, P('caro'), perg, P(t)]), 'aguardar', t);
assert.equal(etapa([of, P('caro'), perg, I('segunda mensagem nossa'), P('sim')]), 'liberar');
assert.equal(etapa([of, P('caro'), perg, P('sim'), I(LINK), P('caro ainda')]), 'liberada');
assert.equal(etapa([of, P('caro'), perg, P('não'), I(`ok. ${Q}`), P('não'), I('Certo'), P('caro')]), null);   // no máximo duas vezes
const so = I('É só o valor que falta ou tem outra dúvida?');
for (const t of ['É só o preço mesmo', 'sim', 'o valor']) assert.equal(etapa([of, P('caro'), perg, P('quanto?'), so, P(t)]), 'perguntar', t);
for (const t of ['tenho medo de errar', 'não é o valor']) assert.equal(etapa([of, P('caro'), perg, P('quanto?'), so, P(t)]), null, t);
assert.equal(etapa([of, P('caro'), perg, P('quanto?'), so, P('sim'), perg, P('fecho')]), 'liberar');
assert.equal(etapa([of, P('caro'), perg, P('quanto?'), so, P('Se fizer por 500 eu fecho')]), 'liberar');
assert.equal(etapa([of, P('caro'), perg, P('Se for 600 eu fecho')]), 'liberar');
for (const t of ['Se for 300 eu fecho', 'não fecho nem por 500']) assert.equal(etapa([of, P('caro'), perg, P(t)]), 'aguardar', t);
// O valor não existe no prompt antes do sim.
for (const e of ['perguntar', 'aguardar']) assert.doesNotMatch(instrucaoNegociacao(e, { valor: 'R$ 497,00', link: LINK }), /R\$ 497|XPTO/);
assert.match(instrucaoNegociacao('liberar', { valor: 'R$ 497,00', link: LINK }), /R\$ 497,00[\s\S]*XPTO-123/);
// Texto pronto.
const g = garantir('Entendo você. Quer que eu mande o link?', 'perguntar'); assert.ok(g.endsWith(Q) && !g.includes('mande'), g);
const l = garantir('Que bom! Vou ver.', 'liberar', { valor: 'R$ 497,00', link: LINK, nome: 'Rui', falas: ['sim'] }); assert.ok(l.startsWith('Rui, consegui') && l.endsWith(LINK), l);
const d = garantir('Dá sim, em até 12x.', 'liberar', { valor: 'R$ 497,00', link: LINK, falas: ['Fecho, parcela?'] }); assert.ok(d.startsWith('Dá sim') && d.endsWith(LINK), d);
assert.equal(garantir(`São R$ 997, com bônus. Não tenho outro valor para te oferecer agora.\n\n${Q}`, 'perguntar'), `São R$ 997, com bônus.\n\n${Q}`);
assert.equal(garantir('Não tenho um valor diferente agora. É só o preço que pesa?', 'aguardar'), 'É só o preço que pesa?');
// Supervisor.
const m = (autor, texto) => ({ autor, texto });
const certo = marcosNegociacao([m('ia', 'por R$ 997'), m('pessoa', 'caro'), m('ia', Q), m('pessoa', 'sim'), m('ia', LINK)], true);
assert.deepEqual(certo, { questionou: true, perguntou: true, liberou: true, fora_de_ordem: false, comprou: true });
assert.equal(marcosNegociacao([m('ia', 'por R$ 997'), m('pessoa', 'caro'), m('ia', LINK)]).fora_de_ordem, true);
assert.equal(marcosNegociacao([m('pessoa', 'oi')]), null);
assert.equal(somarNegociacao([certo, null]).comprou_negociado, 1);
console.log('wa-negociacao ok');
