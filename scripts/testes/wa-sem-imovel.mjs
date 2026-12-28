// 28/12 (dono): o Fred só sugere, conta ou analisa imóvel para quem tem plano pago. Frases reais de 24 a 28/12; fetch simulado, sem custo.
import assert from 'node:assert/strict';
process.env.GEMINI_API_KEY = 'teste'; process.env.CLAUDE_KEY = 'teste';
for (const k of ['SUPABASE_SERVICE_KEY', 'SUPABASE_URL', 'VITE_SUPABASE_URL']) delete process.env[k];
const { falouDeImovel, semSugerir, SEM_IMOVEL, alertaIndevido } = await import('../../api/_wa-sem-imovel.js');

const RUINS = [
  'Posso te mostrar os imóveis de leilão na Zona Norte do Rio nessa faixa de até R$ 150 mil, para você ver o que existe.',
  'Vou buscar os imóveis de leilão até R$ 150 mil que aceitam financiamento.',
  'Refiz a consulta em Carapicuíba, com casas até R$ 100 mil, e por enquanto não apareceu nenhuma.',
  'Em Carapicuíba, por enquanto, não encontrei casa até R$ 100 mil no acervo.',
  'Só pra eu separar os imóveis certos: qual faixa de valor você tem em mente para cada casa?',
  'Quer que eu te mostre quantos imóveis aparecem nessa faixa nas suas regiões?',
  'Assim eu já te mostro o que tem em Santa Luzia dentro dessa faixa.',
  'Mas já consegui ver o panorama: encontrei 11 apartamentos em Brasília até R$ 100 mil, com lances a partir de uns R$ 37 mil.',
  'Se quiser, posso te mostrar já alguns imóveis dessa faixa antes da conversa.',
  'Faz sentido se eu te mostrar também o que aparece em cidades da região?',
  'Filtrando casas em São Paulo até uns 50 mil, encontrei 4 imóveis ativos agora.',
  'Os lances mínimos ficam entre R$ 32 mil e R$ 48 mil, e a maioria sai por volta de 50% abaixo da avaliação.',
  'Se quiser, posso ampliar a busca para cidades vizinhas.',
  'Não consigo mandar o link, mas posso te mostrar 3 casas.',
];
for (const t of RUINS) assert.ok(falouDeImovel(t).length, `passou: ${t}`);
const BOAS = [
  'Os imóveis com link, leiloeiro, edital e análise ficam no Investidor Pro, então não consigo mandá-los por aqui.',
  'No BidPro você encontra casas de leilão judicial e extrajudicial, confere os riscos antes de qualquer lance e conta com a equipe.',
  'Com ele você busca imóveis em Bauru, vê o edital e a matrícula de cada um e gera o relatório de análise antes de qualquer lance.',
  'O treinamento custa R$ 997 à vista ou em até 12 vezes, e já inclui 1 ano do Investidor Pro.',
  'Na Assessoria, o nosso time busca os imóveis para você e acompanha a compra do lance até a posse.',
  'Você prefere focar em encontrar um apartamento ou uma casa para essa renda?',
  'Quer que eu te explique como funciona o Investidor Pro?',
  'Você já tem R$ 100 mil ou mais de reserva separados para a compra do imóvel?',
  'Para buscar imóveis, entre em "Buscar Leilões" e filtre pela cidade.',
  'A busca e a análise de imóveis fazem parte do plano pago.',
  'Você já chegou a dar um lance em algum imóvel, ou está olhando pela primeira vez?',
];
for (const t of BOAS) assert.deepEqual(falouDeImovel(t), [], `barrou: ${t}`);
// Alerta: só como benefício do Investidor Pro, nunca prometido pelo Fred (Carmen, 27/12).
for (const t of [
  'Isso muda com o tempo, então dá para criar um alerta na "Busca de Imóveis" que avisa quando entrar uma casa nesse filtro.',
  'Prefere que eu deixe ativado o alerta na Busca para te avisar assim que entrar algo nesses bairros?',
  'Vou montar um alerta para você. No Investidor Pro você vê o edital.',
  'Posso te avisar quando aparecer uma casa por lá.',
]) assert.ok(alertaIndevido(t).length, `alerta passou: ${t}`);
for (const t of [
  'No Investidor Pro você salva a sua busca e recebe um alerta por e-mail quando entra imóvel novo no seu perfil. Faz sentido para você?',
  'No grupo você recebe os avisos da palestra e o link da sala na hora.',
  'Eu não consigo criar alerta por aqui.',
]) assert.deepEqual(alertaIndevido(t), [], `alerta barrado: ${t}`);
// Insistiu: sai a frase, fica o resto (com os marcadores, menos o do acervo); sem próximo passo, entra o direcionamento.
const s = semSugerir('Anotado, casa em Santos para morar. Vou buscar os imóveis até R$ 150 mil. Você já tentou arrematar antes ou é a primeira vez?\n[[DOSSIE: cidade=Santos]]\n[[ACERVO: uf=SP]]');
assert.match(s, /^Anotado, casa em Santos para morar\. +Você já tentou|^Anotado, casa em Santos para morar\. Você já tentou/); assert.match(s, /DOSSIE/); assert.doesNotMatch(s, /ACERVO|buscar/);
assert.match(semSugerir('[[ACERVO: uf=SP]]'), /plano pago[\s\S]*\?$/); assert.deepEqual(falouDeImovel(semSugerir('')), []);

// Ponta a ponta no responderSuporte: sem plano, o [[ACERVO]] é refeito e nunca sai; com plano, segue como antes.
let fila = []; const ch = [];
globalThis.fetch = async (_u, o = {}) => { ch.push(JSON.parse(o.body)); return new Response(JSON.stringify({ content: [{ type: 'text', text: fila.shift() }] }), { status: 200, headers: { 'content-type': 'application/json' } }); };
const { responderSuporte } = await import('../../api/chat-suporte.js');
const rodar = (completo, ...respostas) => { fila = respostas; ch.length = 0; return responderSuporte({ mensagens: [{ autor_tipo: 'cliente', conteudo: 'me manda casas em Santos' }], memoria: 'x', canal: 'whatsapp', apiKey: 'x', completo }); };
let r = await rodar(false, '[[ACERVO: uf=SP; cidade=Santos]]', 'A busca faz parte do plano pago. É para morar ou investir?\n[[DOSSIE: cidade=Santos]]');
assert.equal(ch.length, 2); assert.equal(r.acervo, null); assert.match(r.resposta, /morar ou investir/);
const prompt = ch[0].system[0].text;
assert.ok(prompt.includes(SEM_IMOVEL)); assert.doesNotMatch(prompt, /<<ACERVO>>|\[\[ACERVO: uf/); assert.match(ch[1].messages.at(-1).content, /não tem plano pago/);
r = await rodar(false, '[[ACERVO: uf=SP]]', '[[ACERVO: uf=SP]]'); assert.equal(r.acervo, null); assert.match(r.resposta, /plano pago/);
r = await rodar(false, 'Você quer morar ou investir?'); assert.equal(ch.length, 1);
r = await rodar(true, '[[ACERVO: uf=SP; cidade=Santos]]');
assert.equal(ch.length, 1); assert.equal(r.acervo.uf, 'SP'); assert.match(ch[0].system[0].text, /\[\[ACERVO: uf=XX/); assert.ok(!ch[0].system[0].text.includes(SEM_IMOVEL));
r = await rodar(false, 'Vale criar o alerta na Busca, que avisa quando entrar uma casa. Quer?', 'No Investidor Pro você recebe um alerta por e-mail quando entra imóvel novo. Faz sentido para você?\n[[OFERTA: investidor_pro]]');
assert.equal(ch.length, 2); assert.equal(r.oferta, 'investidor_pro'); assert.match(ch[1].messages.at(-1).content, /falou de alerta/);
console.log('OK: imóvel só para plano pago; quem não paga recebe pergunta do dossiê ou o produto certo');
