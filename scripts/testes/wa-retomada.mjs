// Retomada da conversa (23/12, dono): uma mensagem nossa por silêncio, escrita a partir do que a pessoa falou, com um caminho só.
import assert from 'node:assert/strict';
import { dispensouLink, jaRetomada, humorDaPessoa, caminhoDaRetomada, instrucaoRetomada, repeticao, motivoRecusa, faltaProximoPasso, assuntoDaPergunta } from '../../api/_wa-retomada.js';
import { lembreteWaDevido, falouDaPalestra, lembrarPalestraWa } from '../../api/_palestra-lembrete-wa.js';

const agora = Date.parse('2026-12-23T11:05:00Z'); // 8h05 de Brasília
const h = (x) => new Date(agora - x * 3600e3).toISOString();
const grupo = { link: 'https://chat.whatsapp.com/X', data: '2026-12-23T23:00:00Z' };

// O caso que originou: convite às 8h00 e lembrete às 8h05, sem ela ter dito nada no meio.
const calada = { ultima_msg_deles_em: h(14), despedida_em: h(0.1) };
assert.equal(jaRetomada(calada, agora), true, 'já saiu uma mensagem neste silêncio');
assert.equal(jaRetomada({ ...calada, ultima_msg_deles_em: h(0.05) }, agora), false, 'ela respondeu: conta de novo');
assert.equal(jaRetomada({ ultima_msg_deles_em: h(5), palestra_lembrete_wa_em: h(3) }, agora), true, 'lembrete também conta');
assert.equal(jaRetomada({ ultima_msg_deles_em: h(20), palestra_lembrete_wa_em: h(12) }, agora), false, 'passado o evento cabe uma retomada');
assert.equal(jaRetomada({}, agora), false);

assert.equal(humorDaPessoa(['Olá', 'Bando de charlatão', 'ok']), 'hostil');
assert.equal(humorDaPessoa(['Vou estudar tudo isso com mais tempo', 'Beleza']), 'encerrou', 'o "beleza" não apaga a despedida');
assert.equal(humorDaPessoa(['Obrigado!']), 'encerrou');
assert.equal(humorDaPessoa(['Então vamos deixa como está ok muito obrigado']), 'encerrou', 'Helio, 23/12');
for (const f of [['Bando de charlatão', 'ok'], ['vamos deixar pra lá', 'obrigado'], ['Agora não'], ['não quero mais, obrigado'], ['Não tenho interesse na aula']]) assert.equal(dispensouLink(f), true, f.join(' | '));
for (const f of [['Obrigado!'], ['Vou pensar'], ['não quero financiar, só à vista'], ['não preciso de muito luxo'], ['Agora não', 'Pensando melhor, quero o link'], []]) assert.equal(dispensouLink(f), false, f.join(' | '));
assert.equal(humorDaPessoa(['Tenho medo de golpe em leilão']), null, 'medo de golpe é dúvida, não acusação');
assert.equal(humorDaPessoa(['Não assisti, queria o link da gravação', 'ok']), null);

const c = (x) => caminhoDaRetomada(x, agora);
assert.equal(c({ grupo }), 'evento');
assert.equal(c({ grupo, recusou: true }), 'solucao', 'recusou o evento: solução');
assert.equal(c({ grupo, conv: { palestra_assistiu_em: h(30) } }), 'solucao', 'já assistiu: solução');
assert.equal(c({ grupo: { ...grupo, data: h(2) } }), 'solucao', 'evento passou');
assert.equal(c({ grupo, assessoria: true }), 'assessoria', 'campanha da Assessoria não vai para a palestra');
const curso = { ofertas: [{ produto: 'curso', em: h(4) }] };
assert.equal(c({ grupo, conv: curso, falas: ['Achei caro'] }), 'pro', 'achou o curso caro: mensalidade');
assert.equal(c({ conv: curso, falas: ['um carro para revender'] }), 'solucao', '"carro" não é "caro"');

for (const caminho of ['evento', 'assessoria', 'pro', 'solucao']) {
  for (const motivo of ['silencio', 'lembrete', 'oferta', 'devolvida']) {
    const t = instrucaoRetomada({ caminho, motivo, quando: 'hoje, às 20h', ultimaFala: 'Não assisti' });
    assert.ok(t.includes('Não assisti') && !/undefined/.test(t), `${caminho}/${motivo}`);
  }
}

const dita = 'Hoje, às 20h, o Tarcísio dá uma aula gratuita mostrando como arrematar com segurança. O link da sala sai no grupo.';
assert.ok(repeticao(dita, dita) === 1);
assert.match(motivoRecusa(dita, [dita]), /repete/);
assert.match(motivoRecusa('Passando para lembrar da aula de hoje às 20h, combinado?'), /pronta/);
assert.match(motivoRecusa('Antes de eu te deixar à vontade, um convite especial.'), /pronta/);
assert.equal(motivoRecusa('A aula passa de novo hoje, às 20h, e você consegue ver do começo. Dá para você nesse horário?', [dita]), null);
assert.equal(motivoRecusa(''), 'vazia');
// Textos que a IA escreveu no ensaio de 23/12 em produção.
assert.match(motivoRecusa('Sem problemas, hoje às 20h tem outra apresentação ao vivo com o Tarcísio. Você consegue acompanhar hoje?'), /ao vivo/);
assert.match(motivoRecusa('A gravação não fica no ar, mas a palestra passa de novo hoje às 20h. Consegue ver?'), /gravação/);
assert.match(motivoRecusa('A palestra não fica gravada, mas passa de novo hoje, às 20h. Consegue entrar?'), /gravação/);
assert.match(motivoRecusa('Boa noite! Hoje às 20h a palestra passa de novo. Consegue ver?'), /cumprimentou/);
assert.match(motivoRecusa('Aqui é o Fred, assistente virtual do BidPro. Você quer falar com um especialista?', ['Santos tem boa procura.']), /apresentou/);
const reserva = 'Quanto você tem separado de reserva para essa operação?';
assert.match(motivoRecusa(`Pensando em um apartamento para morar em Vitória, me conta: ${reserva.toLowerCase()}`, [reserva]), /repete uma pergunta/);
// Segundo ensaio (23/12): a pergunta antiga inteira dentro de uma frase maior; tema inventado; promessa.
assert.match(motivoRecusa('Para eu ajustar os próximos passos com a equipe, quanto você tem separado de reserva para essa operação?', [reserva]), /repete uma pergunta/);
assert.match(motivoRecusa('A palestra é hoje, às 20h, e mostra exatamente como funciona a imissão de posse. Você consegue participar?'), /tema/);
assert.match(motivoRecusa('O curso te ensina exatamente como achar e avaliar essas oportunidades sem erro. Quer conhecer?'), /prometeu resultado/);
assert.equal(motivoRecusa('Nossa equipe acompanha tudo da arrematação até a posse. Quer falar com um especialista?'), null, 'posse na Assessoria é fato');
assert.equal(motivoRecusa('Hoje, às 20h, o Tarcísio mostra na palestra como analisar um imóvel antes do lance. Você consegue participar?'), null);
// Até 27/12 as faixas passavam; a regra do dono de 27/12 ("nem com outras palavras") vale para o ASSUNTO, não só para as palavras.
assert.match(motivoRecusa('Para o apartamento em Vitória, sua reserva fica abaixo ou acima de R$ 100 mil?', [reserva]), /já perguntamos sobre a reserva/);

// O lembrete respeita a mesma régua.
const ev = { data: grupo.data, campanha: 'c1', titulo: 'Palestra X', hora: '20h', grupo: grupo.link };
const conv = { telefone: '5500000000000', nome: 'Ana', canal: 'oficial', ultima_msg_deles_em: h(14) };
assert.equal(lembreteWaDevido({ conv, ev, agoraMs: agora }), 'dia');
assert.equal(lembreteWaDevido({ conv: { ...conv, despedida_em: h(0.1) }, ev, agoraMs: agora }), null, 'convite saiu há 5 min: sem lembrete');
assert.equal(lembreteWaDevido({ conv: { ...conv, ia_pausada_ate: h(-3) }, ev, agoraMs: agora }), null, 'a equipe conduz');
assert.ok(falouDaPalestra(['Não assisti, queria o link da gravação']));
const roda = async (compor, nossa = null) => {
  const saiu = [];
  const sb = async (m, p) => (m === 'PATCH' ? [{ telefone: 'x' }] : p.startsWith('wa_conversas') ? [conv]
    : p.includes('direcao=eq.enviada') ? (nossa ? [{ criado_em: nossa }] : []) : [{ texto: 'quero a vaga' }]);
  const r = await lembrarPalestraWa({ sb, ev, agoraMs: agora, compor, enviar: async (_t, x) => { saiu.push(x); return 'id'; } });
  return { saiu, r };
};
assert.deepEqual((await roda(async () => ({ texto: 'da IA' }))).saiu, ['da IA']);
assert.equal((await roda(async () => ({ calar: 'hostil' }))).saiu.length, 0, 'irritada: silêncio');
assert.match((await roda(async () => { throw new Error('IA fora'); })).saiu[0], /hoje, às 20h/, 'IA fora: texto de reserva');
assert.equal((await roda(async () => ({ texto: 'x' }), h(1))).saiu.length, 0, 'mensagem nossa há 1 h: espera');
// Pontos fracos do ensaio das 17h35 (23/12).
const ev20 = { eventoEm: '2026-12-23T23:00:00Z' };
assert.match(motivoRecusa('Você conseguiu acompanhar a palestra de ontem?', [], ev20), /20h/);
assert.equal(motivoRecusa('Conseguiu acompanhar ontem? Hoje, às 20h, a palestra passa de novo. Dá para você?', [], ev20), null);
assert.equal(motivoRecusa('Você procura casa ou apartamento em Vitória?', []), null, 'fora do evento não exige horário');
assert.match(motivoRecusa('Quer uma equipe conferindo tudo com você para evitar qualquer risco?'), /prometeu/);
assert.match(motivoRecusa('O curso ensina a calcular o lance sem errar. Quer ver?'), /prometeu/);
assert.equal(motivoRecusa('Nossa equipe confere os riscos antes do lance. Quer falar com um especialista?'), null);
// Ensaio das 17h45 (23/12).
assert.match(motivoRecusa('Posso pedir para um dos nossos especialistas te chamar para conversar sobre isso?'), /alguém vai chamar/);
assert.equal(motivoRecusa('Você quer conversar com um dos nossos especialistas sobre Santos?'), null);
assert.match(motivoRecusa('Nossa equipe garante que o leiloeiro e o processo são 100% seguros, quer ver?'), /prometeu/);
assert.equal(motivoRecusa('O medo de imóvel ocupado é comum. Hoje, às 20h, a palestra mostra como analisar um imóvel antes do lance. Você consegue entrar?', [], ev20), null, 'acolher o medo não é inventar tema');
// ÚLTIMA CHANCE (23/12): ninguém fica sem mensagem antes de a janela de 24 h fechar. Horas de Brasília.
const { prazoDaRetomada, ultimaChance, toqueRecente, lembradaDoEvento } = await import('../../api/_wa-retomada.js');
const { equipeParada, hojeDespedir: despedir } = await import('../../api/whatsapp-responder.js');
const br = (s) => `2026-12-${s}:00-03:00`; const ms = (s) => Date.parse(br(s));
assert.equal(prazoDaRetomada(br('22T18:15')), ms('23T18:05'), 'fecha de tarde: 10 min antes');
assert.equal(prazoDaRetomada(br('23T03:21')), ms('23T21:00'), 'fecha de madrugada: 21h da véspera');
assert.equal(prazoDaRetomada(br('23T08:21')), ms('23T21:00'), 'fecha cedo: 21h da véspera');
assert.equal(prazoDaRetomada(br('22T23:52')), ms('23T21:00'), 'fecha tarde da noite: 21h do mesmo dia');
assert.equal(prazoDaRetomada(br('22T21:30'), br('23T20:00')), ms('23T19:50'), 'convidada: antes da palestra, não durante');
assert.equal(prazoDaRetomada(br('22T14:00'), br('23T20:00')), ms('23T13:50'), 'palestra depois do prazo não muda nada');
assert.ok(ultimaChance(br('22T18:15'), ms('23T17:30')) && !ultimaChance(br('22T18:15'), ms('23T16:30')) && !ultimaChance(br('22T18:15'), ms('23T18:10')));
assert.ok(!ultimaChance(undefined));
assert.ok(despedir({ ultima_msg_deles_em: br('23T03:21') }, br('23T03:22'), ms('23T20:10'), { engajada: true }), 'engajada com janela de madrugada: sai às 20h');
assert.ok(toqueRecente(br('23T06:59'), br('23T17:26'), ms('23T20:30')), 'botão às 17h26: nada às 20h30');
assert.ok(!toqueRecente(br('23T14:23'), br('23T14:24'), ms('23T20:30')), 'resposta normal não é recomeço');
assert.ok(lembradaDoEvento({ ultima_msg_deles_em: br('22T23:52'), palestra_lembrete_wa_em: br('23T08:00') }, br('23T20:00'), ms('23T19:00')));
assert.ok(!lembradaDoEvento({ ultima_msg_deles_em: br('22T19:28'), palestra_lembrete_wa_em: br('22T19:35') }, br('23T20:00'), ms('23T19:00')), 'lembrete da noite anterior não conta');
const eq = (x = {}) => equipeParada({ conv: { ultima_msg_deles_em: br('22T17:34'), ...x.conv }, ult: { autor: 'equipe', criado_em: br('22T18:08'), ...x.ult }, status: x.status || 'em_atendimento', agora: ms(x.em || '23T17:00') });
assert.equal(eq(), true, 'parada com a equipe na última hora: a IA assume');
assert.equal(eq({ ult: { autor: 'pessoa', criado_em: br('22T17:34') } }), true, 'ela escreveu e ninguém respondeu');
assert.equal(eq({ em: '23T12:00' }), false, 'ainda há tempo: é da equipe');
assert.equal(eq({ ult: { criado_em: br('23T16:00') } }), false, 'equipe falou há 1 h');
assert.equal(eq({ conv: { escalada_em: br('22T17:40') } }), false, 'pediu humano e espera');
assert.equal(eq({ status: 'aguardando_atendente' }), false); assert.equal(eq({ status: 'finalizado' }), false);
console.log('ok — retomada: uma por silêncio, caminho pela conversa, sem frase pronta nem repetição');

// Segundo contato de quem avaliou a palestra (24/12, dono: Alex, Oseias e Josiane ouviram pergunta de perfil).
const { foraDoCaminho, textoProntoDoCaminho } = await import('../../api/_wa-retomada.js');
const { retomadaDaPalestra, situacaoDaCritica, OFERTA_POS_NOTA, PEDE_COMENTARIO } = await import('../../api/_palestra-avaliacao.js');
const { aceitouProduto } = await import('../../api/_wa-venda.js');
const cv = { autor: 'equipe', texto: 'Oi! Você participou da palestra do BidPro em 23/12. Como você avalia a palestra?' };
const p = (texto) => ({ autor: 'pessoa', texto }), i = (texto) => ({ autor: 'ia', texto });
const rp = (hist, faltas = ['a cidade'], apta = false) => retomadaDaPalestra(hist, situacaoDaCritica(hist, faltas, apta) || { faltas });
const boa = [cv, p('Muito boa'), i(OFERTA_POS_NOTA)], ruim = [cv, p('Não gostei'), i(PEDE_COMENTARIO)];
assert.equal(rp(boa).caminho, 'palestra_oferta'); assert.equal(rp([cv, p('Otima'), i('ok'), p('Gostei de tudo'), { autor: 'equipe', texto: OFERTA_POS_NOTA }]).caminho, 'palestra_oferta');
assert.equal(rp([...boa, p('Qual a cidade com mais leilão?'), i('São Paulo.')]), null, 'mudou de assunto: roteiro geral');
assert.equal(rp([p('oi')]), null); assert.equal(retomadaDaPalestra([], null), null);
assert.equal(rp(ruim).caminho, 'palestra_opiniao');
assert.deepEqual(rp([...ruim, p('faltou exemplo'), i('E a cidade?')]), { caminho: 'palestra_perfil', falta: 'a cidade' });
assert.equal(rp([...ruim, p('faltou exemplo'), i('ok')], [], true).caminho, 'palestra_reuniao'); assert.equal(rp([...ruim, p('faltou exemplo'), i('ok')], []).caminho, 'palestra_curso', '27/12: sem o perfil não há reunião');
assert.equal(rp([...ruim, p('faltou exemplo'), i('O treinamento vai passo a passo. Faz sentido?')], []), null, 'treinamento já oferecido');
for (const t of ['você se imagina começando a dar lances já neste mês ou ainda está estudando o assunto?', 'Você já chegou a tentar arrematar algum imóvel de leilão antes?', 'você prefere aprender o passo a passo com o treinamento ou já arrematar com uma equipe te acompanhando?']) assert.ok(foraDoCaminho('palestra_oferta', t), t);
assert.equal(foraDoCaminho('palestra_oferta', 'O treinamento ajuda a analisar os imóveis. Faz sentido para você dar esse passo agora?'), null, 'a do Ronaldo');
for (const k of ['palestra_oferta', 'palestra_opiniao', 'palestra_reuniao', 'palestra_curso']) { assert.equal(foraDoCaminho(k, textoProntoDoCaminho(k)), null, k); assert.equal(motivoRecusa(textoProntoDoCaminho(k), [OFERTA_POS_NOTA, PEDE_COMENTARIO]), null, k); }
for (const k of ['palestra_oferta', 'palestra_opiniao', 'palestra_reuniao', 'palestra_perfil', 'palestra_curso']) assert.doesNotMatch(instrucaoRetomada({ caminho: k, motivo: 'oferta', falta: 'a cidade' }), /undefined/);
assert.ok(aceitouProduto([{ autor_tipo: 'ia', conteudo: textoProntoDoCaminho('palestra_oferta') }, { autor_tipo: 'cliente', conteudo: 'Sim' }]), 'o sim ao segundo contato libera o link');
assert.equal(foraDoCaminho('solucao', 'qualquer'), null);
console.log('✓ segundo contato depois da avaliação');

// Gatilhos e "acompanhar não é insistir" (24/12, dono): as aberturas reais que ninguém respondeu não saem mais.
for (const t of ['Fico feliz que tenha achado muito boa! Você prefere aprender ou arrematar?', 'Josiane, fico feliz que tenha achado muito boa! Já tentou?', 'Fico contente que tenha gostado da palestra! Faz sentido?']) assert.match(motivoRecusa(t, []) || '', /elogio/, t);
assert.equal(motivoRecusa('Bom ponto o da reforma: ela muda a conta do lance. Faz sentido para você?', []), null);
assert.match(instrucaoRetomada({ caminho: 'solucao', motivo: 'silencio' }), /GATILHOS.*ACOMPANHAR NÃO É INSISTIR/s);
console.log('✓ gatilhos');

// 27/12 (dono): o convite ao especialista é só para quem tem o perfil da Assessoria; acabou a "última cartada" com qualquer reserva.
const quatro = ['Quero casa em Campinas', 'Para morar', '60 mil', 'Parece bom'];
assert.equal(c({ conv: curso, falas: quatro, apta: true }), 'especialista'); assert.equal(c({ conv: curso, falas: quatro }), 'solucao', 'sem o perfil não convida');
assert.equal(c({ conv: curso, falas: quatro, apta: true, nossas: ['Quer falar com um dos nossos especialistas?'] }), 'solucao', 'já convidada: não repete');
assert.equal(c({ conv: curso, falas: ['Muito boa'], apta: true }), 'solucao', 'mal conversou');
assert.equal(c({ falas: quatro }), 'solucao', 'nunca recebeu oferta');
assert.equal(c({ conv: curso, falas: [...quatro, 'Achei caro'] }), 'pro', 'achou caro: primeiro a mensalidade');
assert.equal(c({ conv: { ofertas: [...curso.ofertas, { produto: 'investidor_pro' }] }, falas: [...quatro, 'Achei caro'], apta: true }), 'especialista', 'a mensalidade já foi oferecida');
assert.equal(foraDoCaminho('especialista', textoProntoDoCaminho('especialista')), null);
assert.equal(motivoRecusa(textoProntoDoCaminho('especialista'), []), null);
assert.doesNotMatch(instrucaoRetomada({ caminho: 'especialista', motivo: 'oferta' }), /undefined/);
console.log('✓ especialista só com o perfil');

// Depois do não (24/12, dono)
const { depoisDoNao } = await import('../../api/_wa-retomada.js');
const { segurarLinkVenda } = await import('../../api/_wa-venda.js');
const cl = (conteudo) => ({ autor_tipo: 'cliente', conteudo }), ia = (conteudo) => ({ autor_tipo: 'ia', conteudo });
const semInt = [ia(PEDE_COMENTARIO), cl('Achei ok, mas não tenho interesse agora')];
assert.equal(depoisDoNao('Agradeço o retorno, Lia.\n\nPara eu entender melhor, em qual cidade você pensa?', semInt), 'Agradeço o retorno, Lia.');
const conversa = [cl('Casa em Campinas'), ia('Qual a reserva?'), cl('60 mil'), ia('O treinamento mostra a conta. Faz sentido para você?'), cl('Parece bom, mas agora não')];
assert.match(depoisDoNao('Entendi, Lia. O que pesou: o valor ou o momento?', conversa), /^Entendi, Lia\.$/);
assert.doesNotMatch(depoisDoNao('Entendi. E a cidade?', [...conversa.slice(0, 3), ia('O treinamento ajuda. Quer falar com um dos nossos especialistas?'), cl('Agora não')]), /\?/, 'recusou o convite: para');
assert.equal(depoisDoNao('Tudo bem! Em qual cidade?', [ia('Você já deu algum lance?'), cl('Agora não')]), 'Tudo bem! Em qual cidade?', 'não é recusa');
const url = 'https://www.bidprobrasil.com.br/p/curso/76a935f1-6a1c-4d87-bc20-33b1699db330';
assert.doesNotMatch(segurarLinkVenda(`Obrigado por mandar o comprovante. Já ficou registrado aqui. O link é ${url}`, [cl('Faz sentido'), ia(`É só abrir: ${url}`), cl('[imagem]')]), /\?/);
assert.match(foraDoCaminho('palestra_oferta', 'O treinamento mostra muita coisa. Sabia disso? Faz sentido para você?'), /mais de uma pergunta/);
console.log('✓ depois do não');

// Caso Geovane (24/12, dono): adiar é despedida, e a mesma oferta não sai pela terceira vez.
const { adiou, semTerceiraOferta } = await import('../../api/_wa-retomada.js');
for (const t of ['Quando eu for comprar aí falo com vcs', 'quando for comprar eu chamo', 'Mais para frente eu procuro vocês', 'Assim que receber eu entro em contato', 'ano que vem eu chamo', 'qualquer coisa te chamo']) assert.equal(adiou(t), true, t);
for (const t of ['Quando eu for comprar, falo com quem?', 'Quando é o próximo leilão', 'Quero comprar ano que vem', 'Vou receber só ano que vem', 'Se eu arrematar vou ter que pagar dívida', 'Quero um imóvel barato']) assert.equal(adiou(t), false, t);
assert.equal(humorDaPessoa(['Quando eu for comprar aí falo com vcs']), 'encerrou', 'não recebe retomada');
const curso2 = 'O treinamento Pronto para Arrematar em 7 Dias ensina a ler o edital. Faz sentido para você?';
const geo = [cl('Apartamento em Itapema'), ia(curso2), cl('Vou receber só ano que vem'), ia(curso2)];
const saiu = 'Todo mundo busca desconto em leilão, e o cuidado precisa ser dobrado.\n\nPara morar na Meia Praia, o treinamento Pronto para Arrematar em 7 Dias te ensina a encontrar.\n\nFaz sentido para você dar esse passo agora?';
const barato = semTerceiraOferta(saiu, [...geo, cl('Quero um imóvel barato')]);
assert.match(barato, /^Todo mundo busca[^\n]*dobrado\.$/);
assert.doesNotMatch(barato, /treinamento/);
assert.doesNotMatch(semTerceiraOferta(saiu, [...geo, cl('sei'), ia('Quer falar com um dos nossos especialistas?'), cl('Quero um imóvel barato')]), /\?|treinamento/, 'já convidada: só responde');
assert.equal(semTerceiraOferta(saiu, [...geo.slice(0, 3), cl('Quero um imóvel barato')]), saiu, 'uma oferta só: pode oferecer de novo');
for (const t of ['Quanto custa o curso?', 'Me manda o link', 'Faz sentido sim', 'quero aprender a analisar']) assert.equal(semTerceiraOferta(saiu, [...geo, cl(t)]), saiu, t);
assert.equal(semTerceiraOferta(saiu, [...geo, ia('Como você avalia a palestra?'), cl('Muito boa')]), saiu, 'Muito boa recebe a pergunta da oferta');
{ // 29/12: a terceira oferta cortada deixou só "Anotado, São Paulo."
  const curta = 'Anotado, São Paulo. O treinamento ensina isso. Faz sentido para você?', dela = cl('São paulo');
  assert.equal(semTerceiraOferta(curta, [...geo, dela]), 'Anotado, São Paulo.\n\nO que mais te deixa em dúvida sobre leilão hoje?');
  assert.equal(semTerceiraOferta(curta, [...geo, ia('O que mais te deixa em dúvida sobre leilão hoje?'), dela]), 'Anotado, São Paulo.', 'só uma vez');
}
assert.equal(semTerceiraOferta('Com o Investidor Pro você procura sozinha. Faz sentido?', [...geo, cl('Achei caro')]), 'Com o Investidor Pro você procura sozinha. Faz sentido?', 'outro produto');
assert.match(depoisDoNao('Tudo bem, Geovane! Estamos à disposição!\n\nAté lá, você acompanha os leilões?', [...geo, cl('Quando eu for comprar aí falo com vcs')]), /^Tudo bem, Geovane! Estamos à disposição!$/);
assert.equal(aceitouProduto([ia(curso2), cl('Quero um imóvel barato')]), false, 'procura imóvel, não disse sim ao curso');
for (const t of ['Quero', 'Quero sim', 'Quero o curso para comprar minha casa', 'Sim, quero arrematar um imóvel']) assert.equal(aceitouProduto([ia(curso2), cl(t)]), true, t);
console.log('✓ caso Geovane');

// 29/12, conversas da noite: recusa abreviada, cidade no plural e reunião que não estava marcada.
for (const t of ['Não obg', 'não, obrigado', 'Nao obrigada', 'obg']) assert.equal(humorDaPessoa(['Casa', t]), 'encerrou', t);
assert.equal(humorDaPessoa(['Não obg', 'Quero ver casas em São Paulo']), null, 'voltou a falar: segue');
assert.equal(assuntoDaPergunta('Em quais cidades ou regiões você pensa em procurar?'), 'a cidade');
assert.match(motivoRecusa('A casa é o objetivo, então conferir o imóvel vem primeiro. Em quais cidades ou regiões você pensa em procurar?', ['Em qual cidade ou região você está pensando em arrematar?']), /a cidade/);
assert.match(faltaProximoPasso('Você tinha começado a marcar a conversa com o especialista e ficou para 04/01. Vale chegar com esses dados na mão.'), /não está/);
assert.match(faltaProximoPasso('Sua reunião já está marcada. Quer mais alguma coisa?'), /não está/);
assert.match(faltaProximoPasso('A equipe confere o edital antes do lance.'), /sem pergunta/);
assert.equal(faltaProximoPasso('Falta só escolher o horário do dia 04/01. Prefere 9h ou 15h?'), null);
console.log('✓ conversas de 29/12');

// 29/12, 20h (Carmen): horários oferecidos, reserva já contada, e a retomada perguntou a reserva de novo.
const { horarioEmAberto, assuntosSabidos } = await import('../../api/_wa-retomada.js');
const ficha = { cidades_interesse: [{ cidade: 'X', uf: 'SP' }], capital_disponivel: 100000, perfil_investidor: 'uso_proprio', perfil_ia: { caminho: 'arrematar' } };
const perguntaReserva = 'A casa pode ser conferida com o especialista por vídeo. Qual fica mais perto do que você pensa em usar: até 100 mil ou acima de 100 mil?';
assert.deepEqual(assuntosSabidos(ficha), ['a cidade', 'morar ou investir', 'a reserva', 'aprender ou a equipe fazer']);
assert.deepEqual(assuntosSabidos({}), []);
assert.match(motivoRecusa(perguntaReserva, [], { sabidos: assuntosSabidos(ficha) }), /já contou a reserva/);
assert.equal(motivoRecusa(perguntaReserva, [], {}), null, 'sem a ficha, a pergunta é legítima');
assert.equal(horarioEmAberto(['Tenho estes horários livres (horário de Brasília): segunda-feira às 9h. Qual fica melhor para você?', 'Combinado']), true);
assert.equal(horarioEmAberto(['Qual a sua cidade?']), false);
assert.match(foraDoCaminho('horario', perguntaReserva), /dia e horário/);
const { textoProntoDoCaminho: prontoDe, instrucaoRetomada: instr } = await import('../../api/_wa-retomada.js');
const ph = prontoDe('horario');
assert.equal(foraDoCaminho('horario', ph) || motivoRecusa(ph, [], { sabidos: assuntosSabidos(ficha) }) || faltaProximoPasso(ph), null, 'o texto pronto passa em todas as travas');
assert.match(instr({ caminho: 'horario' }), /HORÁRIO DA REUNIÃO/);
console.log('✓ horário em aberto e ficha conhecida');

// 30/12 (Neuza): a retomada confirmou de novo o período e repetiu "antes de marcar, preciso entender".
{
  const { motivoRecusa: mr, instrucaoRetomada: ir } = await import('../../api/_wa-retomada.js');
  const n = ['Anotado, tarde então 🙂 Antes de marcar, preciso entender um pouco do seu caso. Em qual cidade ou região você está procurando o imóvel?'];
  assert.match(mr('Tarde anotado, Neuza 🙂 Mas antes de marcar, preciso entender melhor seu caso: você quer investir ou morar no imóvel?', n), /confirmou de novo/);
  assert.match(mr('Neuza, antes de marcar preciso entender o que você busca: investir ou morar?', n), /repetiu um trecho/);
  assert.equal(mr('A nossa equipe procura o imóvel, confere os documentos e acompanha você até a posse. O imóvel seria para morar ou investir?', n), null);
  assert.match(mr('A equipe acompanha o caso do edital até a posse. Você já tem uma cidade em mente para essa busca?', n), /já perguntamos sobre a cidade/);
  assert.match(mr('Oi, Neide! A equipe acompanha até a posse. O imóvel seria para morar?', n), /cumprimentou/);
  assert.match(ir({ caminho: 'assessoria', motivo: 'silencio', ultimaFala: 'Tarde' }), /JÁ respondeu a isso/);
}
