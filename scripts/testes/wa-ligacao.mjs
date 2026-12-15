// Ligação ativa pelo WhatsApp (api/_wa-ligacao.js + leitura no webhook).
import assert from 'node:assert/strict';
import { eventosDeLigacao, lerPermissao, telefoneLigavel, textoLigacao, ligacaoEsquecida, aplicarEvento, encerrarEsquecidas, pediuLigacao, pedirLigacaoAutomatico, textoPedidoParaIa, liberadaAte, horaDeOferecerLigacao, TEXTO_PEDIDO_QUENTE } from '../../api/_wa-ligacao.js';
import { lerEntregaWa } from '../../api/whatsapp-webhook.js';

const ID = '00000000-0000-4000-8000-000000000001';
const corpo = (field, value) => ({ entry: [{ changes: [{ field, value }] }] });
const con = lerEntregaWa(corpo('calls', { calls: [{ id: 'wacid.1', event: 'connect', direction: 'BUSINESS_INITIATED', biz_opaque_callback_data: ID, session: { sdp_type: 'answer', sdp: 'v=0 a=ice-pwd:ban' } }] }));
assert.deepEqual(con.ligacoes, [{ tipo: 'connect', call_id: 'wacid.1', id: ID, sdp: 'v=0 a=ice-pwd:ban' }]);
assert.equal(con.eventos.length, 0, 'ligação não vira alerta crítico da conta ("ban" dentro do SDP)');
assert.deepEqual(lerEntregaWa(corpo('calls', { statuses: [{ id: 'wacid.1', type: 'call', status: 'RINGING' }] })).statuses, [], 'status de ligação não é status de mensagem');
assert.deepEqual(eventosDeLigacao({ statuses: [{ id: 'a', status: 'ACCEPTED' }, { id: 'b', status: 'REJECTED' }] }).map((e) => e.tipo), ['accepted', 'rejected']);
const fim = eventosDeLigacao({ calls: [{ id: 'w', event: 'terminate', direction: 'BUSINESS_INITIATED', duration: 312 }, { id: 'x', event: 'terminate' }] });
assert.equal(fim[0].duracao, 312); assert.equal(fim[1].duracao, null, 'sem duração não vira 0 inventado');
assert.deepEqual(eventosDeLigacao({ calls: [{ id: 'r', event: 'connect', direction: 'USER_INITIATED' }] }), [{ tipo: 'recebida', call_id: 'r' }]);

const perm = lerEntregaWa(corpo('messages', { messages: [{ from: '5511999990000', id: 'wamid.9', timestamp: '1767168000', type: 'interactive', interactive: { type: 'call_permission_reply', call_permission_reply: { response: 'accept', is_permanent: false } } }] }));
assert.equal(perm.mensagens[0].resposta_status, 'ignorada', 'a IA não responde à autorização');
assert.match(perm.mensagens[0].texto, /Autorizou a ligação/);
assert.equal(perm.conversas[0].ultima_msg_deles_em, undefined, 'botão não reabre a janela');

assert.deepEqual(lerPermissao({ permission: { status: 'no_permission' }, actions: [{ action_name: 'send_call_permission_request', can_perform_action: false }] }), { status: 'no_permission', expira_em: null, pode_ligar: false, pode_pedir: false });
assert.equal(lerPermissao({ permission: { status: 'temporary', expiration_time: 1767168000 }, actions: [{ action_name: 'start_call', can_perform_action: true }] }).pode_ligar, true);
assert.equal(lerPermissao({}), null, 'sem status: não sei, nunca "autorizado"');
assert.ok(telefoneLigavel('5511999990000') && telefoneLigavel('551151044959') && !telefoneLigavel('351912345678') && !telefoneLigavel('x@lid'));
assert.equal(textoLigacao({ status: 'encerrada', duracao_s: 312 }), '📞 Ligação pelo WhatsApp: 5 min 12 s');
assert.match(textoLigacao({ status: 'nao_atendida', duracao_s: 0 }), /não atendida/);

const agora = Date.parse('2026-12-15T15:00:00Z'); const ha = (s) => new Date(agora - s * 1000).toISOString();
assert.equal(ligacaoEsquecida({ criado_em: ha(60), max_segundos: 3600 }, agora), false);
assert.equal(ligacaoEsquecida({ criado_em: ha(200), max_segundos: 3600 }, agora), true, 'tocou demais');
assert.equal(ligacaoEsquecida({ criado_em: ha(900), atendida_em: ha(800), max_segundos: 3600 }, agora), false);
assert.equal(ligacaoEsquecida({ criado_em: ha(900), atendida_em: ha(800), max_segundos: 600 }, agora), true, 'passou do máximo');

// Conectou depois de a tela desistir: encerra na Meta.
const acoes = []; const graph = async (id, a) => { acoes.push([id, a]); return { ok: {} }; };
await aplicarEvento(async () => ({ id: ID, orfa: true }), { tipo: 'connect', call_id: 'w1' }, graph);
await aplicarEvento(async () => { throw new Error('não deve ir ao banco'); }, { tipo: 'recebida', call_id: 'w2' }, graph);
assert.deepEqual(acoes, [['w1', 'terminate'], ['w2', 'reject']]);
// Não sei se a Meta encerrou: a ligação segue aberta, segurando a reserva do limite.
const w = console.warn; console.warn = () => {};
const sbF = async (m, p) => (m === 'GET' ? [{ id: ID, call_id: 'w3', criado_em: '2020-01-01T00:00:00Z', max_segundos: 60 }] : assert.fail('fechou sem saber: ' + p));
assert.equal(await encerrarEsquecidas(sbF, async () => ({ erro: 'rede', incerto: true })), 0);
console.warn = w;

// Pedido automático (15/12): pediu ou aceitou ligação.
for (const t of ['Pode me ligar?', 'me liga por favor', 'Prefiro ligação', 'Quero uma ligação', 'vocês podem ligar amanhã?', 'Melhor falar por telefone', 'liga pra mim']) assert.equal(pediuLigacao([t]), true, t);
for (const t of ['Não me ligue', 'não precisa ligar', 'Quero e pra logo esse mês', 'Sim', 'me manda o link', 'quero a casa ligada à rua', 'Não quero ligação', 'prefiro sem ligação', 'me interessa esse']) assert.equal(pediuLigacao([t]), false, t);
assert.equal(pediuLigacao(['Pode sim'], 'Posso te ligar agora?'), true);
assert.equal(pediuLigacao(['Não'], 'Posso te ligar agora?'), false);
assert.equal(pediuLigacao(['Sim'], 'Você já arrematou antes?'), false);
const conv = { telefone: '5511999990000', canal: 'oficial', chamado_id: ID, ultima_msg_deles_em: ha(60) };
const meta = (status, pode) => { const env = []; return { env, g: async (m, p, b) => { if (m === 'GET') return { ok: { permission: { status }, actions: [{ action_name: 'send_call_permission_request', can_perform_action: pode }] } }; env.push(b); return { ok: { messages: [{ id: 'wamid.p' }] } }; } }; };
const gravou = []; const sbG = async (m, p, b) => { gravou.push([p.split('?')[0], b]); return [{ id: 1 }]; };
let k = meta('no_permission', true);
assert.equal(await pedirLigacaoAutomatico(sbG, conv, k.g, agora), 'pedido'); assert.equal(k.env.length, 1);
assert.equal(gravou[0][1].autor_tipo, 'ia', 'não conta como resposta da equipe'); assert.equal(gravou[1][1].tipo, 'pedido_ligacao');
k = meta('no_permission', false); assert.equal(await pedirLigacaoAutomatico(sbG, conv, k.g, agora), 'ja_pedido'); assert.equal(k.env.length, 0);
k = meta('temporary', false); assert.equal(await pedirLigacaoAutomatico(sbG, conv, k.g, agora), 'liberada'); assert.equal(k.env.length, 0);
const proibida = async () => assert.fail('não deveria falar com a Meta');
for (const x of [{ optout_em: ha(9) }, { canal: 'evolution' }, { chamado_id: null }, { ultima_msg_deles_em: ha(90000) }, { ultima_msg_deles_em: null }]) assert.equal(await pedirLigacaoAutomatico(sbG, { ...conv, ...x }, proibida, agora), null);
await assert.rejects(pedirLigacaoAutomatico(sbG, conv, async () => ({ erro: 'rede' }), agora), /ilegível/);
assert.equal(textoPedidoParaIa(null), ''); assert.match(textoPedidoParaIa('pedido'), /NÃO prometa horário/);
assert.equal(liberadaAte({ status: 'no_permission' }), null); assert.match(liberadaAte({ status: 'permanent', expira_em: null }), /^9999/);
assert.equal(perm.conversas[0].ligacao_liberada_ate, new Date((1767168000 + 7 * 86400) * 1000).toISOString());

// Lead quente conversando (15/12): o pedido já fica feito. `agora` = 12h em Brasília.
const dela = (texto, s = 60, tipo = 'text') => ({ direcao: 'recebida', tipo, texto, criado_em: ha(s) });
const nossa = (texto, s = 60) => ({ direcao: 'enviada', tipo: 'text', texto, criado_em: ha(s) });
const papo = [dela('Até 300 mil', 60), dela('Salvador', 300), dela('Quero uma casa', 600)];
const of = (msgs, x = {}) => horaDeOferecerLigacao({ temperatura: 'quente', msgs, agora, ...x });
assert.equal(of(papo), true);
assert.equal(of(papo, { temperatura: 'morno' }), false);
assert.equal(of([dela('Oi! Quero garantir minha vaga')]), false, 'só tocou no anúncio');
assert.equal(of([]), false);
assert.equal(of(papo, { agora: agora + 9 * 3600000 }), false, '21h: não é hora');
assert.equal(of([...papo, nossa('📞 Pedido de autorização para ligar: “…”', 5 * 86400)]), false, 'já pediu há 5 dias');
assert.equal(of([...papo, nossa('📞 Pedido de autorização para ligar: “…”', 40 * 86400)]), true);
assert.equal(of([...papo, dela('📞 Não autorizou a ligação pelo WhatsApp', 90 * 86400, 'interactive')]), false, 'recusou: nunca mais sozinho');
assert.equal(of([dela('Não preciso mais não'), ...papo]), false);
assert.equal(of([...papo, dela('prefiro que não me ligue', 900)]), false);
k = meta('no_permission', true); await pedirLigacaoAutomatico(sbG, conv, k.g, agora, TEXTO_PEDIDO_QUENTE);
assert.equal(k.env[0].interactive.body.text, TEXTO_PEDIDO_QUENTE);
assert.equal(pediuLigacao(['Sim'], TEXTO_PEDIDO_QUENTE), true, '"sim" digitado em vez do toque');
console.log('ok — ligação ativa: eventos, autorização, só Brasil, esquecida, recebida recusada');
