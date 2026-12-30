// O produto que cabe na pessoa (30/12, arena, ação 6). Conversas inventadas a partir dos casos da análise.
import assert from 'node:assert/strict';
import * as O from '../../api/_wa-oferta.js';
import { decidirReuniao } from '../../api/_wa-qualificacao.js';
import { entregarLinkVenda, perguntaDoProduto } from '../../api/_wa-venda.js';
const P = (texto) => ({ nossa: false, texto }), I = (texto) => ({ nossa: true, texto });
const cm = (h) => h.map((m) => ({ autor_tipo: m.nossa ? 'ia' : 'cliente', conteudo: m.texto }));
const q = (x) => decidirReuniao({ cidade: 'Santos', objetivo: 'morar', momento: 'comprar', capital: 150000, ...x });
const cabe = (x, hist = []) => O.produtoQueCabe({ qualif: q(x), capital: x.capital === undefined ? 150000 : x.capital, hist });

// Só parcela do mês ou nada guardado.
for (const f of ['Posso pagar 400 por mês', 'Só consigo uns R$ 600,00 mensais', 'não tenho nada guardado', 'Estou sem reserva', 'não tenho dinheiro agora']) assert.ok(O.soTemParcela([f]), f);
for (const f of ['Tenho 40 mil guardados', 'ganho 3000 por mês', 'O aluguel é 900 por mês', 'não tenho nada contra leilão', 'Tenho 40 mil e posso pagar 800 por mês', 'quero uma casa', 'não tenho 100 mil, só 60 mil guardados', 'Entre 50 e 90 mil']) assert.ok(!O.soTemParcela([f]), f);
assert.ok(O.soTemParcela(['quero um imóvel, sendo verdadeira zero de dinheiro guardado'])); assert.ok(O.soTemParcela(['Uns 400', 'Por mês,,'])); assert.ok(!O.soTemParcela(['ganho 3000', 'por mês']));
assert.ok(!O.soTemParcela(['não tenho reserva', 'na verdade tenho 80 mil guardados']), 'a fala mais recente vence');

// A escolha.
assert.equal(cabe({}), 'assessoria'); assert.equal(cabe({ momento: 'aprender' }), 'curso'); assert.equal(cabe({ profissional: true }), 'investidor_pro');
assert.equal(cabe({ capital: null }), null, 'falta a reserva: triagem'); assert.equal(cabe({ arremateProblema: true }), null);
const curso = I(perguntaDoProduto('curso')), pro = I(perguntaDoProduto('investidor_pro'));
assert.equal(cabe({ capital: 90000 }), 'curso');
assert.equal(cabe({ capital: 90000 }, [curso, P('vou ver')]), 'curso', 'sem recusa, não desce');
assert.equal(cabe({ capital: 90000 }, [curso, P('agora não')]), 'investidor_pro', 'caso D: 90 mil ouve o Investidor Pro');
assert.equal(cabe({ capital: 90000 }, [curso, P('agora não'), pro, P('não quero')]), 'nenhum');
assert.equal(cabe({ capital: null }, [P('quero financiar uma casa, posso pagar 400 por mês')]), 'gratis', 'caso B');
assert.equal(cabe({ capital: 40000 }, [P('e pago 400 por mês')]), 'curso', 'com reserva na ficha não é gratuito');

for (const p of ['assessoria', 'curso', 'investidor_pro', 'gratis', 'nenhum']) assert.match(O.textoProdutoQueCabe(p), /PRODUTO QUE CABE/);
assert.equal(O.textoProdutoQueCabe(null), '');

// A trava.
const h = [P('quero casa'), I('Quanto você tem de reserva?'), P('só 400 por mês')];
const vende = 'Entendi, R$ 400 por mês é o que cabe hoje. O treinamento Pronto para Arrematar ensina a escolher o imóvel. Faz sentido para você?';
const g = O.garantirProdutoQueCabe(vende, 'gratis', cm(h));
assert.match(g, /^Entendi, R\$ 400/); assert.doesNotMatch(g, /treinamento/i); assert.match(g, /conta gratuita\. Quer que eu crie a sua\?$/);
assert.doesNotMatch(O.garantirProdutoQueCabe(vende, 'gratis', cm(h), { temConta: true }), /\?/);
assert.doesNotMatch(O.garantirProdutoQueCabe(vende, 'gratis', cm([I('Quer criar a conta gratuita?'), P('depois')])), /conta gratuita/, 'convida uma vez');
assert.equal(O.garantirProdutoQueCabe(vende, 'curso', cm(h)), vende); assert.equal(O.garantirProdutoQueCabe(vende, null, cm(h)), vende);
assert.equal(O.garantirProdutoQueCabe(vende, 'gratis', cm([...h, P('quanto custa o curso?')])), vende, 'pediu o produto: atende');
assert.equal(O.garantirProdutoQueCabe('Em qual cidade você procura?', 'gratis', cm(h)), 'Em qual cidade você procura?');
assert.ok(O.garantirProdutoQueCabe('Que tal o curso?', 'nenhum', cm([I('Oi'), P('ok então')])).length > 10, 'nunca vazio');

// O vocabulário.
const v = O.semFrasesQueAfastam;
assert.equal(v('Com 40 mil disponíveis, a Assessoria ainda não encaixa, porque ela é para quem já tem uns 100 mil.'), 'Com 40 mil disponíveis, a Assessoria fica para um próximo passo, porque ela é para quem já tem uns 100 mil.');
assert.equal(v('Isso é diferente do que a Assessoria pede, então ela não encaixa agora.'), 'Isso é diferente do que a Assessoria pede, então ela fica para um próximo passo.');
assert.equal(v('A Assessoria atende quem já tem R$ 100 mil, então nesse momento ela não encaixa com o que você tem.'), 'A Assessoria atende quem já tem R$ 100 mil, então ela fica para um próximo passo.');
assert.equal(v('Tudo bem, sem pressa. Posso perguntar o que pesou mais pra você: o valor do treinamento ou o momento de começar?'), 'Tudo bem, sem pressa. O que te deixou em dúvida?');
assert.equal(v('Ele ensina a fazer a conta. Faz sentido começar por ele agora?'), 'Ele ensina a fazer a conta. É isso que você procura?');
for (const t of ['O que mais pesou para você na palestra: o conteúdo ou o tempo?', 'O Investidor Pro encaixa melhor.', 'Faz sentido para você?', 'A chave não encaixava? Conta mais.']) assert.equal(v(t), t);

// A pergunta nova também entrega o link no "sim".
const cat = 'https://www.bidprobrasil.com.br/#/p/curso/abc?utm_medium=ia';
assert.match(entregarLinkVenda('Que bom!', cm([I('O treinamento ensina a ler o edital. É isso que você procura?'), P('Sim')]), cat), /\/p\/curso\//);
console.log('wa-oferta: ok');
