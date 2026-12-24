// 15/12 (dono: "pode implementar" o diagnóstico do WhatsApp): robô de empresa, botões da campanha, chegada, promessa e funil. Sem rede.
import assert from 'node:assert/strict';
import { ehAutomatica, respostaDoBotao, botoesDoModelo, falaPedeResposta, soPediuVaga, textoChegada, BOTOES_OBJETIVO, ficouDevendo, catalogoComCondicao, dadoInventado, textoHoraDeMostrar, textoTom, etapasDaConversa, somarFunil, ehEnvioAutomatico } from '../../api/_wa-fluxo.js';
import { quemEInterno } from '../../api/whatsapp-sdr-aprendizado-cron.js';
import { acoesDeAgora } from '../../api/juridico-devolutivas-cron.js';
import { limparSaidaWa, montarCatalogoWa } from '../../api/whatsapp-responder.js';
import { lerPedidoAcervo } from '../../api/_wa-acervo.js';
import { textoSalaParaIa } from '../../api/_palestra-sala-wa.js';

for (const t of ['‎Loja X agradece seu contato. Como podemos ajudar?', 'Olá!!! Como podemos ajudar ?', 'Agradecemos sua mensagem. Não estamos disponíveis no momento, mas responderemos assim que possível.',
  'Agradecemos seu contato, estou em período de férias. Favor entrar em contato com o Sr. Y', 'Olá! Seja bem-vindo(a) à Clínica! Em breve retornaremos seu contato.', 'Olá, Tudo bem? Caso seja o seu primeiro contato, por favor, informe seu nome e como posso te ajudar.',
  'Olá seja Bem vindo(a) Viagens', '👋 Olá! Seja muito bem-vindo(a) à Construções! Agradecemos pelo seu contato!']) assert.ok(ehAutomatica(t), t);
for (const t of ['Já entrei', 'Oi! Quero garantir minha vaga na palestra de terça.', 'Seria meu primeiro contato com leilão', 'Qual o horário de atendimento?', 'Obrigada pelo contato, quero saber mais', 'Vocês podem me ajudar?', 'Vou entrar em contato com meu marido', null]) assert.ok(!ehAutomatica(t), String(t));

const modelo = { autor: 'equipe', texto: 'Estamos AO VIVO na palestra.\n\n[Já entrei · Agora não]' };
assert.deepEqual(botoesDoModelo(modelo.texto), ['Já entrei', 'Agora não']); assert.deepEqual(botoesDoModelo('Custa R$ 10 [link]'), []);
const cfgSala = { de: '2026-12-15T22:50:00Z', inicio: '2026-12-15T23:00:00Z', fim: '2026-12-16T00:00:00Z' };
const b = (falas, agora, nossas = [modelo]) => respostaDoBotao({ falas, nossas, cfgSala, nome: 'Ana Souza' }, Date.parse(agora));
assert.equal(b(['Já entrei'], '2026-12-15T23:20:00Z').acao, 'na_sala'); assert.ok(!b(['Já entrei'], '2026-12-15T23:20:00Z').texto.includes('?'), 'na sala não se puxa conversa');
assert.equal(b(['Já entrei'], '2026-12-16T00:27:00Z').acao, 'assistiu'); assert.equal(b(['Agora não'], '2026-12-15T23:20:00Z').acao, 'agora_nao');
assert.equal(b(['Já entrei', 'quanto custa?'], '2026-12-15T23:20:00Z'), null, 'escreveu algo junto: a IA responde');
// 16/12: "Já entrei" no aviso da véspera, na manhã seguinte, não é presença.
{ const velho = [{ ...modelo, criado_em: '2026-12-15T23:32:00Z' }];
  assert.equal(b(['Já entrei'], '2026-12-16T00:27:00Z', velho).acao, 'assistiu');
  const r = respostaDoBotao({ falas: ['Já entrei'], nossas: velho, cfgSala: null, nome: 'Domingos', replay: { quando: 'hoje (16/12), às 20h' } }, Date.parse('2026-12-16T13:06:00Z'));
  assert.equal(r.acao, 'entrei_tarde'); assert.match(r.texto, /chegou a assistir\?.*hoje \(16\/12\).*responder SIM/); }
assert.equal(b(['Já entrei'], '2026-12-15T23:20:00Z', []), null); assert.equal(b(['Já entrei'], '2026-12-15T23:20:00Z', [{ autor: 'equipe', texto: 'Promoção\n\n[Já entrei · Agora não]' }]), null);

for (const t of ['Quem são vcs', 'Sim, Belo Horizonte', 'Sofri um acidente e estou no hospital', 'vão pastar']) assert.ok(falaPedeResposta(t), t);
for (const t of ['', 'Sim', 'quero', 'ok obrigada', 'manda o link', 'Oi! Quero garantir minha vaga na palestra de terça.', 'Boa noite']) assert.ok(!falaPedeResposta(t), t);
const s = { ...cfgSala, sala: 'x', titulo: 'T', inicioMs: Date.parse(cfgSala.inicio), fimMs: Date.parse(cfgSala.fim) };
assert.match(textoSalaParaIa(s, s.inicioMs + 1, false), /\[\[SALA\]\]/); assert.ok(!/\[\[SALA\]\]/.test(textoSalaParaIa(s, s.inicioMs + 1, true))); assert.equal(textoSalaParaIa(null), '');

assert.ok(soPediuVaga(['Oi', 'Oi! Quero garantir minha vaga na palestra de terça.'])); assert.ok(soPediuVaga(['Oi! Quero participar da palestra Como ficar pronto para arrematar em 7 dias.']));
assert.ok(!soPediuVaga(['Quero garantir minha vaga na palestra. É pago?'])); assert.ok(!soPediuVaga(['Oi'])); assert.ok(!soPediuVaga(['Quero garantir minha vaga', 'moro em Goiânia e tenho 150 mil']));
const ch = textoChegada({ nome: 'Deus é maior', lanc: { titulo: 'Palestra online e gratuita: Como ficar pronto', data: '2027-01-19T23:00:00Z', curto: 'terça-feira, 19/01, às 20h' }, grupo: { link: 'https://chat.whatsapp.com/G' } }, Date.parse('2027-01-10T12:00:00Z'));
assert.match(ch, /^Oi! Sua vaga/); assert.match(ch, /19\/01, às 20h/); assert.equal((ch.match(/\?/g) || []).length, 1); assert.ok(!/e-?mail/i.test(ch)); assert.ok(ch.length < 1024); assert.ok(BOTOES_OBJETIVO.every(([, t]) => t.length <= 20));

const I = (conteudo) => ({ autor_tipo: 'ia', conteudo }); const P = (conteudo) => ({ autor_tipo: 'cliente', conteudo });
assert.equal(ficouDevendo({ resposta: 'Perfeito! Vou te mandar o link da busca.' }), 'promessa'); assert.equal(ficouDevendo({ resposta: 'Te mando o link da Busca já filtrada.' }), 'promessa');
assert.equal(ficouDevendo({ resposta: 'Quer que eu te mande 3 casas?' }), null, 'pergunta não é promessa'); assert.equal(ficouDevendo({ resposta: 'Vou te mandar o link: https://x.y' }), null);
assert.equal(ficouDevendo({ resposta: 'Você pensa em morar?', mensagens: [I('Quer que eu te mande o link da busca?'), P('Sim')] }), 'aceite');
assert.equal(ficouDevendo({ resposta: 'Você pensa em morar?', mensagens: [I('Quer que eu te mande o link da busca?'), P('Sim')], entrega: true }), null);
assert.equal(ficouDevendo({ resposta: 'Até que valor?', mensagens: [I('Já participou de leilão?'), P('Sim')] }), null);

assert.equal(ficouDevendo({ resposta: '' }), 'vazia'); assert.equal(ficouDevendo({ resposta: '', entrega: true }), null, 'só marcador com ação não é vazia');
const perg = [P('O acesso ao curso é por quanto tempo? Tem suporte?')]; const inv = (resposta, mensagens = perg) => dadoInventado({ resposta, mensagens, base: 'CURSO: R$ 997 (inclui 90 dias do Investidor Pro).' }).length;
assert.equal(inv('O acesso fica liberado por um ano inteiro.'), 1); assert.equal(inv('O suporte é feito com a nossa equipe.'), 1); assert.equal(inv('O acesso é vitalício.'), 1);
assert.equal(inv('O curso inclui 90 dias do Investidor Pro.'), 0); assert.equal(inv('Sobre o suporte, não tenho essa informação confirmada.'), 0);
assert.equal(inv('A posse leva uns seis meses e o acesso ao imóvel depende do juiz.', [P('Quanto custa?')]), 0, 'não perguntou disso');
assert.equal(lerPedidoAcervo('[[ACERVO: cidade=Santos/SP; tipos=casa]]').uf, 'SP'); assert.equal(lerPedidoAcervo('[[ACERVO: cidade=Santos]]'), null);
assert.equal(ficouDevendo({ resposta: 'Aqui: https://www.bidprobrasil.com.br/#/busca?uf=SP' }), 'busca');
assert.match(textoHoraDeMostrar({ cidades_interesse: [{ cidade: 'Santos', uf: 'SP' }], faixa_capital: '150_400k' }, []), /\[\[ACERVO/); assert.equal(textoHoraDeMostrar({ cidades_interesse: [{ cidade: 'Santos' }] }, []), '');
assert.equal(textoHoraDeMostrar({ cidades_interesse: [{ cidade: 'Santos' }], faixa_capital: 'x' }, [I('veja https://b/#/imovel/1')]), '');
assert.match(textoTom([I('Que ótimo! Qual cidade?'), P('Santos'), I('E o valor?')], Date.parse('2026-12-16T00:27:00Z')), /21:27[\s\S]*comece direto pelo assunto[\s\S]*terminaram em pergunta/);

const m = (autor, texto, tipo) => ({ autor, texto, tipo });
const e1 = etapasDaConversa({ msgs: [m('pessoa', 'quero a vaga'), m('ia', 'Oi')], conv: {} }); assert.equal(e1.respondeu, false);
const e2 = etapasDaConversa({ msgs: [m('equipe', 'campanha'), m('pessoa', 'oi'), m('ia', 'https://b/#/imovel/1')], dossie: { cidades_interesse: [{}], faixa_capital: 'x' }, conv: { oferta_em: 'x' }, comprou: true });
assert.ok(Object.values(e2).every(Boolean)); assert.equal(somarFunil([e1, e2]).respondeu, 1); assert.ok(ehEnvioAutomatico(m('ia', 'x', 'link_sala'))); assert.ok(!ehEnvioAutomatico(m('ia', 'Qual cidade?')));
const interno = quemEInterno({ contasTeste: [{ id: 'a' }], coprodutores: ['5571999990000'], ignorar: ['b'] });
assert.ok(interno({ user_id: 'a' })); assert.ok(interno({ user_id: 'b' })); assert.ok(interno({ telefone: '557199990000' }), 'sem o 9º dígito'); assert.ok(interno({}, 'admin')); assert.ok(!interno({ user_id: 'c', telefone: '5511988887777' }, 'top2')); assert.ok(!interno({ user_id: null }));

assert.deepEqual(acoesDeAgora({ acao_agora: [], pendencias_nossas: ['Pagar guia'] }), [], 'nada a fazer: sem e-mail');
assert.deepEqual(acoesDeAgora({ acao_agora: ['Empresa: acompanhar despacho do juiz', 'Escritório: aguardar cálculos', 'Manter controle sobre as parcelas', 'Pagar a guia de R$ 381,53 até 20/12'] }), ['Pagar a guia de R$ 381,53 até 20/12']);
assert.deepEqual(acoesDeAgora({ pendencias_nossas: ['Enviar a certidão'] }), ['Enviar a certidão'], 'IA sem o campo: avisa');
assert.equal(limparSaidaWa('[áudio] Que bom!'), 'Que bom!');
assert.equal(limparSaidaWa('Aqui está.\n\nIsso esclareceu sua dúvida?'), 'Aqui está.');
const idC = '11111111-2222-3333-4444-555555555555';
const cat = montarCatalogoWa({ cursos: [{ id: idC, titulo: 'Curso X', preco: 997, ativo: true, concede_meses: 3 }] });
const esp = `https://www.bidprobrasil.com.br/p/curso/${idC}?utm_source=whatsapp&oferta=ESPECIAL`;
const lanca = [{ ativo: true, data: '2026-12-15T23:00:00Z', fecha_em: '2026-12-20T02:59:00Z', oferta: `Preço normal (R$ 997). DEPOIS: o curso por R$ 397 à vista. Link: ${esp} . Fim.` }];
const vale = catalogoComCondicao(cat, lanca, Date.parse('2026-12-16T12:00:00Z'));
assert.ok(vale.includes(esp) && vale.includes('R$ 397') && !vale.includes('997')); assert.match(vale, /19\/12/);
for (const q of ['2026-12-15T23:30:00Z', '2026-12-20T03:00:00Z']) assert.equal(catalogoComCondicao(cat, lanca, Date.parse(q)), cat, 'fora do prazo: preço normal');
console.log('ok — robô, botões, chegada, promessa, sala, tom, funil e devolutivas');
