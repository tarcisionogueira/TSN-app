// Diretrizes da IA (22/12): o que entra no prompt, o que o supervisor pode propor e o que a auditoria grava.
import assert from 'node:assert/strict';
import { textoDiretrizes, propostasDoSupervisor, auditoriasValidas } from '../../api/_ia-diretrizes.js';

const ativas = [
  { id: 1, origem: 'dono', prioridade: 1, tema: 'pagamento', regra: 'Pergunte a reserva, não a forma de pagamento.', criado_em: '2026-12-22' },
  { id: 2, origem: 'supervisor', prioridade: 2, tema: 'conversa', regra: 'Uma pergunta por vez: no máximo 1 pergunta por mensagem.', criado_em: '2026-12-17' },
];

// Prompt: dono primeiro, e corte por tamanho é DITO.
const t = textoDiretrizes(ativas);
assert.ok(t.indexOf('Do dono') < t.indexOf('Das conversas'));
assert.match(textoDiretrizes(ativas, { teto: 60 }), /1 diretriz\(es\) de prioridade menor ficaram fora/);
assert.equal(textoDiretrizes([]), '');
console.log('✓ prompt: dono primeiro e corte declarado');

// Propostas: repetição literal e troca de regra do DONO não passam; troca de lição passa.
const p = propostasDoSupervisor([
  { titulo: 'Uma pergunta por vez', acao: 'no máximo 1 pergunta por mensagem.' },
  { titulo: 'Reserva', acao: 'Pergunte a forma de pagamento antes da reserva.', substitui_id: 1 },
  { titulo: 'Pergunta única', acao: 'Uma pergunta por mensagem e nunca duas.', substitui_id: 2, tema: 'inexistente' },
  { titulo: 'x' },
], ativas, 'uuid-rodada');
assert.equal(p.length, 2);
assert.equal(p[0].substitui_id, null, 'regra do dono não pode ser substituída pelo supervisor');
assert.equal(p[1].substitui_id, 2);
assert.equal(p[1].tema, 'conversa');
assert.ok(p.every((x) => x.status === 'proposta' && x.origem === 'supervisor' && x.sugestao_id === 'uuid-rodada'));
console.log('✓ propostas: nascem propostas, sem repetir e sem mexer na regra do dono');

// Auditoria: só grava o que foi avaliado; número ilegível NÃO vira zero.
const a = auditoriasValidas([{ id: 1, violadas: 3, exemplo: 'conversa 4: perguntou à vista ou parcelado' }, { id: 2, violadas: 'muitas' }, { id: 99, violadas: 0 }, { id: 1, violadas: 50 }], ativas, 20, '2026-12-22T10:00:00Z');
assert.deepEqual(a.map((x) => x.id), [1]);
assert.equal(a[0].ultima_auditoria.violadas, 20, 'limitado ao total de conversas lidas');
assert.deepEqual(auditoriasValidas([{ id: 1, violadas: 0 }], ativas, 0), [], 'sem conversa lida não há auditoria');
console.log('✓ auditoria: só o que foi avaliado, sem zero falso');

// Base de leilão (24/12): SÓ assinante pago recebe; quem não paga é direcionado, sem a resposta técnica no prompt.
const { textoLeilao, planoCompleto } = await import('../../api/_conhecimento-leilao.js');
for (const role of ['top2', 'top2_anual', 'assessorado', 'clube', 'combo', 'veiculos', 'admin']) assert.ok(planoCompleto(role), role);
for (const role of ['explorador', null, undefined, '']) assert.ok(!planoCompleto(role), String(role));
for (const re of [/carta não paga lance/, /metade da avaliação/, /abaixo da metade ele NÃO pode aceitar/, /25% ou mais de entrada/, /Nunca prometa contemplação/, /nunca Pix para pessoa física/]) assert.match(textoLeilao(true), re);
assert.doesNotMatch(textoLeilao(true), /Súmula/);
for (const v of [false, undefined, 'true']) { assert.match(textoLeilao(v), /NÃO tire dúvida de leilão/); assert.doesNotMatch(textoLeilao(v), /metade da avaliação|30 meses|preço vil/); }
const { readFileSync } = await import('node:fs');
const chat = readFileSync(new URL('../../api/chat-suporte.js', import.meta.url), 'utf8');
assert.match(chat, /textoLeilao\(completo\)/); assert.doesNotMatch(chat, /preço vil|Súmula 478/);
const wa = readFileSync(new URL('../../api/whatsapp-responder.js', import.meta.url), 'utf8');
assert.equal((wa.match(/await responderSuporte\(\{/g) || []).length, (wa.match(/responderSuporte\(\{ completo: completoNa\(/g) || []).length, 'toda chamada da IA diz o plano');
console.log('✓ leilão: base completa só para plano pago, nos dois canais');

// Trava (24/12): frases REAIS do ensaio. As que ensinaram caem; as que só mostram domínio e direcionam passam.
const { ensinaLeilao, semEnsinar } = await import('../../api/_conhecimento-leilao.js');
for (const f of [
  'No segundo leilão o lance mínimo costuma ser o saldo devedor da dívida, mas o banco pode aceitar até menos.',
  'No leilão judicial a ordem de venda vem de um juiz por causa de uma dívida, e no extrajudicial o banco vende direto.',
  'Não perde nada, Rita: a caução ou o valor depositado para o lance só é usado se você vencer.',
  'A carta entra depois quitando ou amortizando essa operação.',
  'Em leilão judicial, o IPTU atrasado sai do valor pago.',
]) assert.ok(ensinaLeilao(f).length, f);
for (const f of [
  'Dívida de condomínio e IPTU atrasados é um dos pontos que mais muda o lucro de um arremate, e a resposta exata está no edital de cada imóvel.',
  'O curso Pronto para Arrematar em 7 Dias custa R$ 997 em até 12 vezes e inclui 1 ano do Investidor Pro.',
  'A equipe acompanha você em leilão judicial e extrajudicial, do edital à posse.',
  'A carta de crédito não paga o lance do leilão. Quanto você tem em dinheiro, fora a carta?',
  'O nosso parceiro tem grupos de 650 pessoas, com 2 a 3 sorteadas por mês, e sorteio não tem data.',
  'Encontrei 14 apartamentos em Santos, com lances de R$ 120 mil a R$ 300 mil.',
  'Não pague: leilão de verdade tem site oficial e edital.',
]) assert.equal(ensinaLeilao(f).length, 0, f);
const limpa = semEnsinar('No segundo leilão o lance mínimo é a dívida.\n[[PERFIL: interesse=curso]]');
assert.match(limpa, /arrematar com a nossa equipe/); assert.match(limpa, /\[\[PERFIL: interesse=curso\]\]/); assert.doesNotMatch(limpa, /mínimo/);
console.log('✓ trava: explicação de leilão não sai para quem não paga');

// A dúvida reconhecida na fala da pessoa; pedido de imóvel, preço e perfil não caem aqui.
const { notaDaDuvida } = await import('../../api/_conhecimento-leilao.js');
for (const f of ['Se o apartamento tiver condomínio e IPTU atrasado, quem paga?', 'E se tiver gente morando no imóvel do banco?', 'Qual a diferença de judicial e extrajudicial?', 'Se eu der o lance e não ganhar, perco o dinheiro?', 'No segundo leilão do banco, qual é o menor valor que aceitam?', 'descobri um problema que não estava no edital, posso desistir?']) assert.match(notaDaDuvida(f), /NÃO responda à dúvida/, f);
assert.match(notaDaDuvida('Como funciona o consórcio de vocês?'), /NÃO opine/);
// 27/12: negou o consórcio e tem carta de crédito do banco (financiamento): não recebe o texto do consórcio.
for (const f of ['Não é carta de consórcio.É carta de credito Caixa.', 'tenho carta de crédito da Caixa', 'não é consórcio']) assert.doesNotMatch(notaDaDuvida(f), /cons[óo]rcio/i, f);
for (const f of ['tenho uma carta de crédito contemplada no valor de 70.000,00', 'carta de crédito da Caixa já contemplada', 'Não entendi o consórcio', 'consórcio não é ruim?']) assert.match(notaDaDuvida(f), /cons[óo]rcio/i, f);
for (const f of ['Quero apartamento em condomínio em Santos, tem opção?', 'Quanto custa o curso?', 'Tenho 80 mil guardados', 'Como faço para assinar o Investidor Pro?', 'Oi, tudo bem?', '', null]) assert.equal(notaDaDuvida(f), '', String(f));
console.log('✓ dúvida de leilão reconhecida na fala; pedido de imóvel e de produto passam');

// Consórcio (24/12, dono): com capital = lance no consórcio, comprar e alugar; sem capital = o grupo do parceiro.
const { temCapital } = await import('../../api/_conhecimento-leilao.js');
const C = (conteudo) => ({ autor_tipo: 'cliente', conteudo }); const F = (conteudo) => ({ autor_tipo: 'ia', conteudo });
for (const f of ['Tenho 80 mil guardados', 'juntei R$ 120.000', 'tenho capital para contemplar']) assert.equal(temCapital([C(f)]), true, f);
for (const f of ['Não tenho dinheiro guardado, consigo pagar uma parcela', 'estou sem reserva']) assert.equal(temCapital([C(f)]), false, f);
for (const f of ['Tenho uma carta de crédito contemplada de 70 mil', 'Quero um imóvel de 200 mil', 'Consórcio vale a pena?']) assert.equal(temCapital([C(f)]), null, f);
assert.equal(temCapital([F('Quanto você tem guardado?'), C('uns 150 mil'), F('Qual cidade?'), C('Santos')]), true);
assert.equal(temCapital([C('tenho 80 mil guardados'), C('na verdade não tenho mais reserva')]), false);
// 24/12, dono: não opinar na estratégia; 27/12: consórcio não dá reunião por si só; quem tem reserva segue o perfil. Texto fixo, seja qual for a resposta da IA.
const { revisarConsorcio } = await import('../../api/_conhecimento-leilao.js');
const OPINOU = 'Vale sim, Rita! Use o dinheiro como lance, contemple, compre e alugue: o aluguel paga a parcela. O dinheiro fica reservado na carta.\n[[DOSSIE: capital=80 mil]]\n[[ACERVO: cidade=Santos]]';
const resp = (ms, pago = false) => revisarConsorcio(OPINOU, notaDaDuvida(ms.at(-1).conteudo, ms, pago), ms);
const OPINIAO = /vale sim|contemple|aluguel|reservado|alugue|aumenta a chance/i;
for (const [ms, pago] of [
  [[C('Consórcio vale a pena? Tenho 80 mil guardados')]], [[C('Consórcio vale a pena? Tenho 80 mil guardados')], true], [[C('Consórcio vale a pena?')], true],
  [[F('Quanto você tem guardado hoje?'), C('uns 150 mil'), F('Qual cidade?'), C('Consórcio seria uma boa pra mim?')]],
  [[C('Consórcio vale a pena?'), F('Depende.\n\nQuanto você tem guardado hoje para investir?'), C('uns 80 mil')]],
]) {
  const r = resp(ms, pago);
  assert.match(r, /quer comprar um imóvel logo ou primeiro aprender|quer aprender a arrematar por conta própria ou/); assert.doesNotMatch(r, /especialista|reuni/i); assert.doesNotMatch(r, OPINIAO); assert.doesNotMatch(r, /ACERVO/);
  assert.match(r, /\[\[DOSSIE: capital=80 mil\]\]$/); assert.equal((r.match(/\?/g) || []).length, 1, r);
}
const naoSabe = resp([C('Consórcio vale a pena?')]); assert.match(naoSabe, /Quanto você tem guardado hoje para investir\?/); assert.doesNotMatch(naoSabe, OPINIAO);
const carta = resp([C('Tenho uma carta contemplada de 70 mil. Posso usar no leilão?')]);
assert.match(carta, /não paga lance de leilão/); assert.match(carta, /fora a carta\?/); assert.doesNotMatch(carta, OPINIAO);
assert.match(resp([C('Tenho uma carta contemplada'), F(carta), C('uns 60 mil')]), /não paga lance de leilão[^]*quer comprar um imóvel logo ou primeiro aprender/);
assert.match(resp([C('Nesse consórcio de vocês eu sou contemplada rápido?')]), /650 pessoas[^]*não tem data[^]*Quanto você tem guardado/);
assert.doesNotMatch(resp([C('Não tenho carta de consórcio, vale a pena?')]), /não paga lance/);
const denovo = resp([C('Consórcio vale? Tenho 80 mil guardados'), F('Você quer comprar um imóvel logo ou primeiro aprender mais sobre leilão?'), C('mas o consórcio garante?')]);
assert.doesNotMatch(denovo, /\?/); assert.match(denovo, /https:/); assert.doesNotMatch(denovo, /especialista/);
assert.match(notaDaDuvida('Consórcio serve?', [C('Não tenho dinheiro guardado'), C('Consórcio serve?')]), /NÃO tem capital/);
for (const f of ['Quem paga o condomínio atrasado?', 'Como funciona consórcio?']) assert.equal(notaDaDuvida(f, null, true), '', f);
assert.equal(notaDaDuvida('Quero sim', [F('Quer falar com um dos nossos especialistas?'), C('Quero sim')]), '');
assert.equal(revisarConsorcio('Oi.', ''), 'Oi.'); assert.equal(revisarConsorcio(null, 'CONSÓRCIO: x'), null);
console.log('✓ consórcio: sem opinião; quem tem reserva segue as perguntas do perfil, com texto fixo');

// Os quatro pontos do ensaio de 24/12, com as frases REAIS que saíram.
const { minimoErrado, comMinimoCerto } = await import('../../api/_conhecimento-leilao.js');
assert.ok(minimoErrado('O menor valor que aceitam é metade da avaliação. Abaixo disso é considerado "preço vil".\n\nMas o importante é: o banco não precisa aceitar nem metade. Se quiser, ele pode aceitar menos — depende dele.'));
assert.ok(minimoErrado('O que a lei garante é que ele NÃO pode vender abaixo de 50% da avaliação sem motivo.'));
for (const f of [comMinimoCerto(''), 'O banco fixa a dívida como piso; a partir daí ele pode aceitar menos, mas nunca fica abaixo de metade da avaliação.', 'O condomínio acompanha o imóvel.']) assert.ok(!minimoErrado(f), f);
assert.match(comMinimoCerto('x\n[[DOSSIE: cidade=Santos]]'), /\[\[DOSSIE: cidade=Santos\]\]/);
assert.match(notaDaDuvida('Consórcio serve?', [C('Não tenho dinheiro guardado')]), /Que valor de parcela do consórcio cabe no seu mês\?/);
assert.match(notaDaDuvida('No segundo leilão do banco, qual é o menor valor que aceitam?', null, true), /A metade só limita o caso 2/);
console.log('✓ pergunta da parcela e valor mínimo do segundo leilão');

// Sem capital: só a instrução falhou em duas rodadas seguidas (frases reais); o código fecha com a pergunta da parcela.
const notaSem = notaDaDuvida('Consórcio serve?', [C('Não tenho dinheiro guardado, consigo pagar uma parcela')]);
const linkA = 'https://www.bidprobrasil.com.br/#/alavancagem';
for (const f of [
  'A carta de consórcio contemplada compra o imóvel numa venda comum, não direto no leilão.\n\nTemos um parceiro com grupos de 650 pessoas; 2 a 3 saem sorteadas por mês. O sorteio não tem data certa e pode demorar, mas se quiser registrar seu interesse, mando o link.\n\nAntes disso, quanto você tem guardado agora para dar o lance? E qual cidade você quer comprar?\n[[DOSSIE: objetivo=aluguel]]',
  `Consórcio é uma boa alavancagem, mas só depois de você já ter o imóvel comprado.\n\nTemos um parceiro com grupos de 650 pessoas, com 2 a 3 contempladas por mês. Sorteio não tem data marcada e pode demorar, mas se quiser registrar, é por aqui: ${linkA}\n\nEnquanto isso, dá pra usar outras formas de pagamento. Qual cidade você está pensando?`,
]) {
  const t = revisarConsorcio(f, notaSem);
  assert.equal((t.match(/\?/g) || []).length, 1, t); assert.match(t, /Que valor de parcela do consórcio cabe no seu mês\?/);
  assert.equal(t.split(linkA).length, 2, t); assert.match(t, /650/); assert.doesNotMatch(t, /cidade|formas de pagamento|já ter o imóvel/);
}
assert.match(revisarConsorcio('Oi.\n[[DOSSIE: a=b]]', notaSem), /\[\[DOSSIE: a=b\]\]$/);
assert.doesNotMatch(revisarConsorcio('Certo.', notaSem, [F('Que valor de parcela do consórcio cabe no seu mês?')]), /Que valor de parcela/);
console.log('✓ consórcio sem capital: uma pergunta só, a da parcela, com o link');

// Os dois deslizes da rodada final (frases reais): promessa de financiamento e ordem da carta.
const { corrigirFinanciamento } = await import('../../api/_conhecimento-leilao.js');
const fin = 'Se você quer começar agora e não tem capital guardado para o lance, o caminho mais seguro é juntar uma reserva ou explorar o financiamento habitacional (CEF, Bradesco, Santander), que a maioria dos leilões aceita.';
assert.equal(corrigirFinanciamento(`${fin}\n\nQual cidade?`), 'Financiamento depende do edital de cada imóvel: só vale quando ele aceita.\n\nQual cidade?');
assert.doesNotMatch(revisarConsorcio(`Temos um parceiro com grupos de 650 pessoas.\n\n${fin}`, notaSem), /inanciament/);
for (const f of ['Encontrei 14 imóveis, e 9 aceitam financiamento.', 'Muitos imóveis de banco são só à vista e não aceitam financiamento.', 'Financiamento e FGTS só valem quando o edital aceita.', 'O curso ensina a ler o edital.', '', null]) assert.equal(corrigirFinanciamento(f), f);
console.log('✓ financiamento depende do edital');

// Rodada de 24/12, 20h35 (frases reais): a metade só vale quando ninguém cobre a dívida; e quem não tem reserva não ouve "a reserva que você tem".
const ruim = 'O mínimo é a dívida com os encargos. Se ninguém cobrir, o banco pode aceitar menos, de pelo menos metade da avaliação.\n\nSe a avaliação é 500 mil, o banco não aceita lance menor que 250 mil, mesmo que a dívida seja menor.';
assert.ok(minimoErrado(ruim));
assert.ok(!minimoErrado('Lance que cobre a dívida é aceito, mesmo que a dívida seja menor que metade da avaliação.'));
assert.ok(!minimoErrado(comMinimoCerto('')));
assert.match(textoLeilao(true), /lance que cobre a dívida é aceito, mesmo que a dívida seja menor que metade/);
const sc = revisarConsorcio('Consórcio ajuda, mas funciona diferente do leilão. A carta contemplada compra o imóvel numa venda comum, não no leilão — o lance você paga com dinheiro que já tem separado.\n\nTemos um parceiro com grupos de 650 pessoas e 2 a 3 sorteadas por mês.\n\nEnquanto isso, o lance em leilão com a reserva que você tem faz mais sentido.\n\nQue valor cabe?', notaSem);
assert.match(sc, /A carta contemplada compra o imóvel numa venda comum, não no leilão\.?/); assert.doesNotMatch(sc, /reserva|já tem|faz mais sentido/); assert.match(sc, /650/); assert.match(sc, /cabe no seu mês\?$/);
assert.match(revisarConsorcio('A carta não paga o lance do leilão, que é à vista.', notaSem), /não paga o lance do leilão/);
console.log('✓ segundo leilão: dívida menor que a metade vale; sem capital não ouve "a reserva que você tem"');

// 26/12 (dono): "não é pra ser um consultor de leilão via ia"; produtos e onde fica cada função, sim.
{
  const { LEILAO_SEM_PLANO, CONHECIMENTO_LEILAO } = await import('../../api/_conhecimento-leilao.js');
  assert.match(LEILAO_SEM_PLANO, /NEM SEM ELA PERGUNTAR/); assert.match(LEILAO_SEM_PLANO, /ONDE FICA NO BIDPRO/); assert.doesNotMatch(CONHECIMENTO_LEILAO, /NEM SEM ELA PERGUNTAR/);
  const { GATILHOS } = await import('../../api/_gatilhos.js'); assert.doesNotMatch(GATILHOS, /dica curta/);
  const { limparSaidaWa } = await import('../../api/whatsapp-responder.js');
  assert.equal(limparSaidaWa('Obrigada, Ana! Você não é obrigada a comprar.'), 'Obrigado, Ana! Você não é obrigada a comprar.');
  console.log('✓ sem consultoria de graça, com o caminho das funções; Fred diz obrigado');
}
