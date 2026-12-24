// Avaliação da palestra pelo WhatsApp (23/12). Sem rede.
import assert from 'node:assert/strict';
import { lerAvaliacao, gravarAvaliacao, sessaoDoConvite, resumirAvaliacoes, PEDE_COMENTARIO } from '../../api/_palestra-avaliacao.js';
import { variaveisDaPessoa } from '../../api/_wa-lotes.js';
import { MODELOS } from '../../api/_wa-modelos.js';
const agora = Date.parse('2026-12-26T13:00:00Z');
const modelo = MODELOS.find((m) => m.name === 'evt_avaliacao_palestra');
const texto = modelo.components[0].text.replace('{{1}}', 'Ana').replace('{{2}}', '17/12');
const convite = { wamid: 'w1', autor: 'equipe', tipo: 'template', texto, criado_em: '2026-12-26T12:00:00Z' };
const saida = (t) => /^sair$/i.test(t);
const ler = (minhas, nossas = [convite]) => lerAvaliacao({ minhas, nossas, saida }, agora);
const bot = (t, w = 'w1') => ({ texto: t, tipo: 'button', contexto_wamid: w });
for (const [t, n] of [['Muito boa', 'muito_boa'], ['Regular', 'regular'], ['Não gostei', 'nao_gostei']]) assert.deepEqual([ler([bot(t)]).nota, ler([bot(t)]).pedir], [n, true]);
assert.equal(ler([bot('Regular', 'outro')]), null, 'botão de outra mensagem');
const junto = ler([bot('Muito boa'), { texto: 'gostei dos exemplos', tipo: 'text' }]);
assert.deepEqual([junto.nota, junto.comentario, junto.pedir], ['muito_boa', 'gostei dos exemplos', false]);
const depois = ler([{ texto: 'faltou falar de posse', tipo: 'text' }], [{ wamid: 'w2', texto: PEDE_COMENTARIO, criado_em: '2026-12-26T12:30:00Z' }, convite]);
assert.deepEqual([depois.nota, depois.comentario, depois.pedir], [null, 'faltou falar de posse', false]);
assert.equal(ler([{ texto: 'quanto custa?', tipo: 'text' }], [{ wamid: 'w3', texto: 'Oi, tudo bem?', criado_em: '2026-12-26T12:40:00Z' }, convite]), null, 'conversa já seguiu');
assert.equal(ler([{ texto: 'sair', tipo: 'text' }]), null, 'saída não é comentário');
assert.equal(ler([{ texto: '[áudio]', tipo: 'audio' }]), null);
assert.equal(ler([bot('Regular')], [{ wamid: 'x', texto: 'oi', criado_em: '2026-12-26T12:00:00Z' }]), null, 'sem convite');
assert.equal(lerAvaliacao({ minhas: [bot('Regular')], nossas: [convite] }, agora + 20 * 86400e3), null, 'vencido');
assert.equal(sessaoDoConvite(texto, convite.criado_em), '2026-12-17'); assert.equal(sessaoDoConvite(texto, '2027-01-04T12:00:00Z'), '2026-12-17');
// Data por pessoa no lote
const rot = modelo.rotulos;
assert.deepEqual(variaveisDaPessoa(['Investidor', 'data de cada pessoa'], rot, 'LUCAS', 'palestra:2026-12-17'), ['Lucas', '17/12']);
assert.deepEqual(variaveisDaPessoa(['Investidor', 'x'], rot, 'LUCAS', 'homio:lancamento'), ['Lucas', 'x']);
// Banco simulado: pede o comentário só na primeira vez; o segundo comentário soma.
const chamadas = []; let linha = null;
const sb = async (m, p, b) => { if (m === 'GET') return linha ? [linha] : []; chamadas.push(b); linha = { ...linha, ...b }; return null; };
assert.equal((await gravarAvaliacao(sb, '55', ler([bot('Muito boa')]))).pedir, true);
assert.equal((await gravarAvaliacao(sb, '55', ler([bot('Regular')]))).pedir, false);
await gravarAvaliacao(sb, '55', depois); assert.deepEqual([linha.nota, linha.comentario, linha.sessao], ['regular', 'faltou falar de posse', '2026-12-17']); assert.ok(!('nota' in chamadas[2]));
const r = resumirAvaliacoes([{ sessao: '2026-12-17', nota: 'regular', comentario: 'a' }, { sessao: '2026-12-17', nota: 'muito_boa' }]);
assert.deepEqual([r.length, r[0].regular, r[0].muito_boa, r[0].comentarios.length], [1, 1, 1, 1]);
console.log('ok: avaliação da palestra');

// Lote à espera da Meta, conversa depois da nota e preço cobrado (23/12)
const { situacaoDoModelo, ESPERA_META } = await import('../../api/_wa-lotes.js');
const { precosDaMeta } = await import('../../api/_wa-custo.js');
const { palestraAvaliada, textoPosAvaliacao } = await import('../../api/_palestra-avaliacao.js');
const novo = { criado_em: '2026-12-24T01:00:00Z', motivo_pausa: null }; const esperou = { ...novo, motivo_pausa: ESPERA_META };
assert.ok(situacaoDoModelo(novo, { status: 'PENDING' }, agora).esperar);
assert.ok(situacaoDoModelo(novo, { status: 'PENDING' }, agora + 12 * 86400e3).pausar);
assert.ok(situacaoDoModelo(esperou, { status: 'APPROVED', category: 'UTILITY' }, agora).enviar);
assert.match(situacaoDoModelo(esperou, { status: 'APPROVED', category: 'MARKETING' }, agora).pausar, /marketing/);
assert.ok(situacaoDoModelo(novo, { status: 'APPROVED', category: 'MARKETING' }, agora).enviar, 'marketing escolhido na tela segue');
assert.ok(situacaoDoModelo(novo, { status: 'REJECTED' }, agora).pausar); assert.ok(situacaoDoModelo(novo, undefined, agora).pausar);
const h = [{ autor: 'equipe', texto, ocorrido_em: '2026-12-26T12:00:00Z' }, { autor: 'pessoa', texto: 'Muito boa' }];
assert.equal(palestraAvaliada(h, agora), '17/12'); assert.equal(palestraAvaliada(h, agora + 20 * 86400e3), null); assert.equal(palestraAvaliada([{ autor: 'pessoa', texto }], agora), null);
assert.ok(!/ao vivo|grava[çc]/i.test(textoPosAvaliacao('17/12', 'x')));
const pt = (start, pricing_category, volume, cost, pricing_type = 'REGULAR') => ({ start, pricing_category, volume, cost, pricing_type });
const pr = precosDaMeta({ pricing_analytics: { data: [{ data_points: [pt(1797000000, 'UTILITY', 10, 0.35), pt(1798000000, 'UTILITY', 10, 0.4), pt(1798000000, 'UTILITY', 5, 0, 'FREE_CUSTOMER_SERVICE')] }] } });
assert.deepEqual([pr.UTILITY.preco, pr.UTILITY.volume, pr.MARKETING], [0.04, 20, undefined]); assert.deepEqual(precosDaMeta({}), {});
console.log('ok: espera da Meta, conversa e custo');
