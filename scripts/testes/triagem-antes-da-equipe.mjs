// 15/12 (dono): "evitar direcionar ao atendente e focar nas soluções da plataforma… assim evita essa expectativa".
// Substitui a triagem de 13–14/12: a IA não oferece atendente; escala só com insistência ou no que só a equipe faz.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { textoBairros, textoTriagemEquipe, textoAssessoria, motivoEscalada, passarParaAssessoria, AVISO_RETOMADA } from '../../api/whatsapp-responder.js';

const completo = { perfil_investidor: ['revenda'], perfil_ia: { caminho: 'aprender' }, cidades_interesse: [{ cidade: 'Maceió', uf: 'AL' }], faixa_capital: '150_400k' };
for (const a of [{ dossie: {} }, { dossie: completo }, { perfil: { role: 'explorador' }, dossie: {} }, { dossie: {}, lancamentoVigente: true }]) {
  const t = textoTriagemEquipe(a);
  assert.match(t, /NÃO ofereça atendente/);
  assert.match(t, /Busca de imóveis/);
  assert.match(t, /NÃO passa a conversa para ninguém da equipe, nem para o Tarcísio, mesmo que a pessoa peça ou insista/, '24/12: substitui o repasse');
  assert.match(t, /"Agendar conversa" \(o botão\)/); assert.match(t, /#\/agendar/);
  assert.doesNotMatch(t, /PERGUNTE se quer falar|vai falar com ela|assim que puder/);
}
assert.match(textoTriagemEquipe({ dossie: {}, lancamentoVigente: true }), /GRUPO/);
// 29/12: o bloco de venda passou a citar GRUPO sempre (condicionado a haver palestra); o que muda com lançamento é o trecho a mais.
assert.notEqual(textoTriagemEquipe({ dossie: {} }), textoTriagemEquipe({ dossie: {}, lancamentoVigente: true }));

// Dossiê: cita só as lacunas (caso Felipe) e some quando completo.
const felipe = textoTriagemEquipe({ dossie: { perfil_investidor: ['revenda'], cidades_interesse: [{ cidade: 'Maceió', uf: 'AL' }] } });
assert.match(felipe, /aprender primeiro ou já arrematar/);
assert.match(felipe, /quanto tem para investir/);
assert.doesNotMatch(/Ainda falta saber[^.]*/.exec(felipe)[0], /o objetivo/); assert.match(felipe, /vale o perfil de sempre/);
assert.doesNotMatch(textoTriagemEquipe({ dossie: completo }), /Ainda falta saber/);

// Cliente pagante: sem bloco (pediu pessoa, a equipe é avisada).
assert.equal(textoTriagemEquipe({ perfil: { role: 'top2' }, dossie: {} }), '');

// Nenhuma outra instrução do WhatsApp manda oferecer atendente; a retomada não promete gente.
assert.match(AVISO_RETOMADA, /^Desculpe a demora!/, 'prefixo usado para não repetir o aviso em 24 h');
assert.doesNotMatch(AVISO_RETOMADA, /equipe|pessoa/);
const fonte = readFileSync(new URL('../../api/chat-suporte.js', import.meta.url), 'utf8') + readFileSync(new URL('../../api/whatsapp-responder.js', import.meta.url), 'utf8');
assert.doesNotMatch(fonte, /PERGUNT(E|AR) se (ela )?quer (falar|conversar) com alguém da equipe|ANTES DE PASSAR PARA A EQUIPE/);
console.log('✓ equipe: a IA resolve pela plataforma no começo; quem não é cliente vai à reunião, nunca ao repasse');

// 17/12 (dono): nos demais produtos, a pessoa escolhe comprar ou falar com o atendente; o aviso já diz o produto.
assert.equal(motivoEscalada({ escalar: true, oferta: 'investidor_pro' }), 'quer falar com atendente sobre o Investidor Pro');
assert.equal(motivoEscalada({ escalar: true, oferta: 'xyz' }), 'pedido de atendimento humano');
{
  const roteiro = readFileSync(new URL('../../api/chat-suporte.js', import.meta.url), 'utf8');
  assert.match(roteiro, /TRIAGEM POR PRODUTO/);
  assert.match(roteiro, /VALIDAR O INTERESSE/);
  assert.match(roteiro, /COMO CONVERSAR/);
  assert.match(roteiro, /Assessoria não tem link de compra/);
}
console.log('✓ triagem por produto: valida o interesse, Assessoria vai à reunião');

// 15/12 (dono, caso Bela): a Assessoria é a exceção — apresentada, com interesse CONFIRMADO vai para a equipe.
{
  const a = textoAssessoria(null);
  assert.match(a, /perto da praia/);
  assert.match(a, /quer saber mais/);
  assert.match(a, /CONFIRMOU O INTERESSE[\s\S]*REUNIÃO COM O ESPECIALISTA/); assert.doesNotMatch(a, /ESCALAR|entrar em contato/);
  assert.equal(textoAssessoria({ role: 'assessorado' }), '', 'quem já tem não recebe a oferta');
  assert.equal(motivoEscalada({ escalar: true, oferta: 'assessoria' }), 'interesse na Assessoria');
  assert.equal(motivoEscalada({ escalar: true, bug: true, oferta: 'assessoria' }), 'falha relatada (BUG)');
  assert.equal(motivoEscalada({ escalar: true }), 'pedido de atendimento humano');
  console.log('✓ Assessoria: apresenta, confirma o interesse e leva ao agendamento');
}

// 15/12 (dono, "direto para mim"): o interesse na Assessoria troca o atendente do chamado; falhou = null, nunca finge.
{
  const chamadas = [];
  const fake = ({ cfg = [{ value: 'dono-1' }], perfil = [{ id: 'dono-1', nome: 'Dono' }], gravou = [{ id: 'ch' }] } = {}) => async (m, path, body) => {
    chamadas.push([m, path, body]);
    return path.startsWith('app_config') ? cfg : path.startsWith('perfis') ? perfil : gravou;
  };
  assert.equal((await passarParaAssessoria('ch', fake())).id, 'dono-1');
  assert.deepEqual(chamadas.at(-1), ['PATCH', 'chamados?id=eq.ch', { atendente_id: 'dono-1', atendente_nome: 'Dono' }]);
  const erro = console.error; console.error = () => {};
  assert.equal(await passarParaAssessoria('ch', fake({ cfg: [] })), null, 'sem configuração');
  assert.equal(await passarParaAssessoria('ch', fake({ perfil: [] })), null, 'perfil fora da equipe');
  assert.equal(await passarParaAssessoria('ch', fake({ gravou: [] })), null, 'nada gravado não é sucesso');
  console.error = erro;
  console.log('✓ Assessoria: o chamado passa para o responsável configurado');
}

// 15/12 (dono): bairro é a ÚLTIMA pergunta do dossiê, feita uma vez.
{
  const cheio = { ...completo, tipos_imovel: ['casa'] };
  assert.match(textoBairros(cheio), /bairros de Maceió/);
  assert.equal(textoBairros({ ...cheio, faixa_capital: null }), '', 'dossiê incompleto: ainda não');
  assert.equal(textoBairros({ ...cheio, perfil_ia: { caminho: 'aprender', bairros: [{ bairro: 'Pajuçara' }] } }), '');
  assert.equal(textoBairros({ ...cheio, perfil_ia: { caminho: 'aprender', bairros_tanto_faz: 'sim' } }), '');
  assert.equal(textoBairros(cheio, [{ autor_tipo: 'ia', conteudo: 'Em quais bairros você tem mais interesse?' }]), '', 'não repete');
  console.log('✓ bairros: última pergunta do dossiê, uma vez só');
}

// 22/12 (dono): campanha própria da Assessoria — dossiê, pessoa preparada, "sim" e só então a agenda; sem grupo nem ligação.
{
  const { veioPelaAssessoria, textoCampanhaAssessoria } = await import('../../api/whatsapp-responder.js');
  const ad = { origem: { headline: 'Assessoria para arrematar seu imóvel' } };
  const ppa = { origem: { headline: 'Pronto para Arrematar Imóveis em 7 Dias' } };
  const pronta = 'Oi! Quero a assessoria para arrematar meu imóvel.';
  assert.equal(veioPelaAssessoria({ conv: ad, falas: ['Oi'] }), true);
  assert.equal(veioPelaAssessoria({ conv: ppa, falas: ['Quero garantir minha vaga', pronta, 'Campinas'] }), true, 'o sinal mais novo vale');
  assert.equal(veioPelaAssessoria({ conv: ad, falas: [pronta, 'Quero participar da palestra'] }), false);
  assert.equal(veioPelaAssessoria({ conv: ad, falas: [pronta, 'Não quero palestra'] }), true);
  assert.equal(veioPelaAssessoria({ conv: ppa, falas: ['Quero mais informações'] }), false);
  assert.equal(veioPelaAssessoria({}), false);
  const c = textoCampanhaAssessoria();
  assert.match(c, /R\$ 100 mil/); assert.match(c, /especialistas/); assert.match(c, /Com o SIM[\s\S]*#\/agendar/);
  const { textoAgendaParaIa } = await import('../../api/_wa-agenda.js');
  const ca = textoCampanhaAssessoria({}, true);
  assert.match(ca, /\[\[AGENDA: oferecer\]\]/); assert.doesNotMatch(ca, /#\/agendar/);
  for (const x of [ca, c, textoAssessoria(null, true), textoAgendaParaIa({ livres: [] })]) assert.doesNotMatch(x, /prefere que a gente|Tipo de imóvel e reserva são OBRIG/i);
  assert.match(textoAssessoria(null), /R\$ 100 mil/); assert.doesNotMatch(textoAssessoria(null), /150 mil/);
  // Fiação: o pedido automático de ligação e a despedida com grupo respeitam a campanha.
  const f = readFileSync(new URL('../../api/whatsapp-responder.js', import.meta.url), 'utf8');
  assert.doesNotMatch(f, /horaDeOferecerLigacao|TEXTO_PEDIDO_QUENTE/, '23/12: nada de pedido de ligação espontâneo'); assert.match(f, /canal === 'oficial' && !campanhaAssessoria/);
  assert.match(f, /daAssessoria \? null : await grupoVigente/);
  console.log('✓ campanha da Assessoria: dossiê → preparada → sim → agenda; sem palestra, grupo ou ligação');
}
{
  const { segurarAgenda } = await import('../../api/whatsapp-responder.js');
  const L = 'https://www.bidprobrasil.com.br/#/agendar';
  const nossa = (conteudo) => ({ autor_tipo: 'ia', conteudo });
  const perg = 'Quer marcar a conversa com um dos nossos especialistas?';
  assert.equal(segurarAgenda(`Resumo do caso. ${perg}\n\n${L}`, [nossa('Qual é o seu e-mail?')]), `Resumo do caso. ${perg}`);
  const so = segurarAgenda(`Entendi o seu caso.\n\nEscolha o dia por este link:\n${L}`, []);
  assert.doesNotMatch(so, /agendar|link/); assert.match(so, /Entendi o seu caso\.\n\nQuer falar/);
  assert.doesNotMatch(segurarAgenda(`Marque por aqui: ${L} . Até lá!`, []), /https/);
  const dela = (conteudo) => ({ autor_tipo: 'cliente', conteudo });
  assert.equal(segurarAgenda(`Perfeito, Paulo!\n\nEscolha o dia por aqui:\n${L}`, [nossa(perg), dela('Quero')]), 'Perfeito, Paulo!\n\nMe passa o seu e-mail para eu liberar o link do agendamento?');
  assert.match(segurarAgenda(`Escolha aqui:\n${L}`, [nossa(perg), dela('Quero'), nossa('Me passa o seu e-mail para eu liberar o link do agendamento?'), dela('a@b.com')]), /agendar/, 'com o e-mail o link sai');
  assert.match(segurarAgenda(`Escolha aqui:\n${L}`, [nossa(perg), dela('Quero'), nossa('Me passa o seu e-mail para eu liberar o link?'), dela('não uso')]), /agendar/, 'não insiste no e-mail');
  assert.equal(segurarAgenda('Qual cidade?', []), 'Qual cidade?');
  // 27/12 (dono): sem o perfil da Assessoria o link não sai nem com o sim e o e-mail.
  const simEmail = [nossa(perg), dela('Quero'), nossa('Me passa o seu e-mail para eu liberar o link do agendamento?'), dela('a@b.com')];
  const pobre = segurarAgenda(`Escolha aqui:\n${L}`, simEmail, { capital_disponivel: 40000 }); assert.doesNotMatch(pobre, /agendar/); assert.match(pobre, /treinamento/);
  assert.match(segurarAgenda(`Escolha aqui:\n${L}`, simEmail, {}), /Em qual cidade/);
  assert.match(segurarAgenda(`Escolha aqui:\n${L}`, simEmail, { cidades_interesse: [{ cidade: 'X' }], perfil_investidor: ['revenda'], perfil_ia: { caminho: 'arrematar' }, capital_disponivel: 1e5 }), /agendar/);
  console.log('✓ agenda da Assessoria: link só depois da pergunta');
}
// 22/12 (dono): anúncio do workshop convida já na primeira resposta; recusou → avalia o potencial, sem insistir.
{
  const { recusouEvento, chegouPeloWorkshop, momentoDoGrupo, cabeConvite } = await import('../../api/whatsapp-responder.js');
  const P = (texto) => ({ autor: 'pessoa', texto }); const I = (texto) => ({ autor: 'ia', texto });
  assert.ok(recusouEvento([P('Não tenho interesse na aula')])); assert.ok(recusouEvento([P('não quero participar')]));
  assert.ok(recusouEvento([I('Quer participar da aula?'), P('Não, obrigado')]));
  assert.ok(!recusouEvento([I('Você já tentou arrematar?'), P('Não')])); assert.ok(!recusouEvento([P('Não posso hoje')]));
  assert.ok(!recusouEvento([P('Não tenho interesse em carro')])); assert.ok(!recusouEvento([P('não quero participar'), P('Mudei de ideia, quero minha vaga')]));
  const conv = { origem: { source_type: 'ad', headline: 'Pronto para Arrematar Imóveis em 7 Dias' } };
  assert.ok(chegouPeloWorkshop({ conv, falas: ['Posso ter mais informações?'] }));
  assert.ok(!chegouPeloWorkshop({ conv, assessoria: true })); assert.ok(!chegouPeloWorkshop({ conv, falas: ['vocês têm assessoria?'] }));
  assert.ok(!chegouPeloWorkshop({ conv: { ...conv, palestra_assistiu_em: 'x' } })); assert.ok(!chegouPeloWorkshop({ conv: {} }));
  const agora = Date.parse('2026-12-22T11:00:00Z'); const grupo = { link: 'https://g', data: '2026-12-22T23:00:00Z', titulo: 't' };
  const m = momentoDoGrupo({ conv, grupo, falasPessoa: 1, workshop: true }, agora);
  assert.ok(m.pronto && m.convite); assert.match(m.texto, /CONVIDE AGORA/);
  assert.ok(!momentoDoGrupo({ conv: { ...conv, grupo_convidado_em: 'x', grupo_convidado_link: 'https://g' }, grupo, falasPessoa: 1, workshop: true }, agora).convite, 'convida uma vez só');
  assert.ok(!momentoDoGrupo({ conv, grupo, falasPessoa: 1, workshop: true }, Date.parse('2026-12-23T01:00:00Z')).convite, 'evento passado não convida');
  assert.match(momentoDoGrupo({ conv, grupo, falasPessoa: 4, workshop: true, recusou: true }, agora).texto, /não convide de novo[\s\S]*R\$ 100 mil/);
  assert.ok(cabeConvite({ resposta: 'oi' })); assert.ok(!cabeConvite({ resposta: 'oi', escalar: true })); assert.ok(!cabeConvite({ resposta: 'oi', oferta: 'assessoria' }));
  console.log('✓ anúncio do workshop: convite na primeira resposta; recusou, avalia o potencial');
}
{
  const { completarConvite, colarGrupo } = await import('../../api/whatsapp-responder.js');
  const g = { data: '2026-12-22T23:00:00Z', link: 'https://g' }; const ag = Date.parse('2026-12-22T11:00:00Z');
  const c = completarConvite('Aqui é o Fred. O que te chamou atenção?', g, ag);
  assert.match(c, /^Aqui é o Fred\.\n\nHoje, às 20h, o Tarcísio[\s\S]*grupo:\n\nO que te chamou atenção\?$/);
  assert.match(colarGrupo(c, g.link), /grupo:\n\nhttps:\/\/g\n\nO que te chamou atenção\?$/);
  assert.match(completarConvite('Oi!', { data: '2026-12-23T23:00:00Z' }, ag), /Amanhã, às 20h/);
  // 30/12 (dono): a oferta especial entra em todo convite do anúncio, uma vez.
  assert.equal(completarConvite('A aula é hoje às 20h. Topa?', g, ag), 'A aula é hoje às 20h. Na palestra será feita uma oferta especial para quem participar. Topa?');
  assert.match(completarConvite('A aula é hoje às 20h. O link sai no grupo.\n\nTopa?', g, ag), /às 20h\. Na palestra será feita uma oferta especial para quem participar\. O link sai no grupo\.\n\nTopa\?$/);
  assert.equal((completarConvite('Aqui é o Fred. O que te chamou atenção?', g, ag).match(/oferta especial/g) || []).length, 1);
  assert.equal(completarConvite('Hoje às 20h, com oferta especial. Topa?', g, ag), 'Hoje às 20h, com oferta especial. Topa?');
  assert.equal(completarConvite('Oi?', g, Date.parse('2026-12-23T01:00:00Z')), 'Oi?', 'evento passado não entra');
  console.log('✓ convite do anúncio sempre com dia e hora');
}
// 22/12: nada interno vaza, "ao vivo" só no horário, uma pergunta por mensagem e a ficha da Assessoria em ordem.
{
  const { limparSaidaWa, carimboDoPassado, semAoVivoFalso, umaPergunta, proximoDaAssessoria } = await import('../../api/whatsapp-responder.js');
  const velho = new Date(Date.now() - 86400e3).toISOString();
  const c = carimboDoPassado({ autor: 'equipe', texto: 'Estamos AO VIVO agora!', ocorrido_em: velho });
  assert.match(c, /^\[mensagem de/); assert.equal(carimboDoPassado({ autor: 'ia', texto: 'Qual cidade?', ocorrido_em: velho }), '');
  assert.equal(limparSaidaWa(c + 'Oi, tudo bem?'), 'Oi, tudo bem?');
  assert.equal(limparSaidaWa('[mensagem de 22/12, 13:00, já passou: o que ela diz sobre "agora" ou horário NÃO vale per_venda_curso] Olá!'), 'Olá!', 'o vazamento real');
  assert.equal(limparSaidaWa('[mensagem de 22/12, 13:00, já passou\n\nOlá!'), 'Olá!');
  const g = { data: '2026-12-22T23:00:00Z' }; const as9 = Date.parse('2026-12-22T12:00:00Z'); const as2030 = Date.parse('2026-12-22T23:30:00Z');
  const f = 'Oi, João! O Tarcísio está ao vivo agora mostrando o erro. Você já viu algum imóvel?';
  assert.equal(semAoVivoFalso(f, { grupo: g }, as9), 'Oi, João! Você já viu algum imóvel?');
  assert.equal(semAoVivoFalso(f, { grupo: g }, as2030), f, 'no horário pode'); assert.equal(semAoVivoFalso(f, { emCurso: true }, as9), f);
  assert.equal(semAoVivoFalso('A aula é ao vivo?', { grupo: g }, as9), 'A aula é ao vivo?');
  assert.equal(umaPergunta('Maravilha. Qual tipo de imóvel você está buscando e qual é o seu objetivo?'), 'Maravilha. Qual tipo de imóvel você está buscando?');
  assert.equal(umaPergunta('Casa ou apartamento? E busca para morar ou alugar?'), 'Casa ou apartamento?');
  assert.equal(umaPergunta('Posso te chamar de Ana? Qual cidade você procura?'), 'Posso te chamar de Ana? Qual cidade você procura?');
  const fim = 'É isso? Quer falar com um dos nossos especialistas?'; assert.equal(umaPergunta(fim), fim);
  // 24/12 (dono): quatro perguntas — cidade, investir ou morar, comprar logo ou aprender, R$ 100 mil. Tipo de imóvel não é uma delas.
  assert.equal(proximoDaAssessoria({}).length, 4); assert.doesNotMatch(proximoDaAssessoria({}).join(), /tipo de im/);
  assert.match(proximoDaAssessoria({ cidades_interesse: [{ cidade: 'X' }] })[0], /investir ou morar/);
  assert.deepEqual(proximoDaAssessoria({ cidades_interesse: [1], perfil_investidor: ['revenda'], perfil_ia: { caminho: 'arrematar' }, capital_disponivel: 1e5, formas_pagamento: ['a_vista'] }), []);
  {
    const { segurarDadosPessoais, semNomeCompleto } = await import('../../api/whatsapp-responder.js');
    const cli = (c) => ({ autor_tipo: 'cliente', conteudo: c }); const nos = (c) => ({ autor_tipo: 'ia', conteudo: c });
    const completo = { cidades_interesse: [{ cidade: 'X' }], perfil_investidor: ['revenda'], perfil_ia: { caminho: 'arrematar' }, capital_disponivel: 1e5 };
    // Caso real do Mário (22/12): dossiê completo, especialista ainda não perguntado → sai o pedido, entra a pergunta certa.
    const r1 = segurarDadosPessoais('É ótimo ter essa tranquilidade, Mario. Para fecharmos essa parte, me confirma por favor seu nome completo e o seu melhor e-mail?', [cli('100 a 300'), nos('Quanto tem?')], completo);
    assert.doesNotMatch(r1, /e-?mail|nome/i); assert.match(r1, /especialistas\?$/);
    // Dossiê incompleto → a próxima pergunta do dossiê, não a do especialista.
    assert.match(segurarDadosPessoais('Entendi. Qual o seu e-mail?', [], { cidades_interesse: [1] }), /investir ou para morar/);
    // Depois de perguntarmos do especialista, o e-mail é o passo certo e fica.
    const ok = 'Perfeito! Me passa o seu e-mail para eu liberar o link do agendamento?';
    assert.equal(segurarDadosPessoais(ok, [nos('Quer falar com um dos nossos especialistas?'), cli('Quero')], completo), ok);
    // Fora da Assessoria: nunca "nome completo".
    assert.equal(semNomeCompleto('Me diz seu nome completo?'), 'Me diz seu nome?');
  }
  console.log('✓ nome e e-mail só depois da pergunta do especialista; nunca nome completo');
  // 22/12 (dono): forma de pagamento não é pergunta do dossiê — com a reserva, a ficha está completa.
  assert.deepEqual(proximoDaAssessoria({ cidades_interesse: [1], perfil_investidor: ['revenda'], perfil_ia: { caminho: 'arrematar' }, capital_disponivel: 1e5 }), []);
  console.log('✓ sem vazamento de carimbo, sem "ao vivo" falso e uma pergunta por mensagem');
}
{
  const { avisoVencido, completarConvite, limparSaidaWa } = await import('../../api/whatsapp-responder.js');
  const velho = new Date(Date.now() - 6 * 86400e3).toISOString();
  const a = avisoVencido({ autor: 'equipe', texto: 'Oi! Estamos AO VIVO agora! Entre', ocorrido_em: velho });
  assert.match(a, /já acabou/); assert.doesNotMatch(a, /AO VIVO/); assert.equal(limparSaidaWa(a + ' Oi!'), 'Oi!');
  assert.equal(avisoVencido({ autor: 'equipe', texto: 'Estamos AO VIVO agora!', ocorrido_em: new Date().toISOString() }), '');
  assert.equal(avisoVencido({ autor: 'pessoa', texto: 'estamos ao vivo?', ocorrido_em: velho }), ''); assert.equal(avisoVencido({ autor: 'ia', texto: 'Estamos ao vivo' }), '');
  const c = completarConvite('Aqui é o Fred.\n\nMe conta: o que te chamou atenção?\n\nEstou por aqui.', { data: '2026-12-22T23:00:00Z' }, Date.parse('2026-12-22T11:00:00Z'));
  assert.match(c, /Estou por aqui\.\n\nHoje, às 20h[\s\S]*grupo:\n\nMe conta: o que te chamou atenção\?$/);
  console.log('✓ aviso vencido fora do histórico e pergunta sempre por último');
}
