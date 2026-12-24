// Ligação ativa pelo WhatsApp (api/_wa-ligacao.js + leitura no webhook).
import assert from 'node:assert/strict';
import { eventosDeLigacao, lerPermissao, telefoneLigavel, textoLigacao, ligacaoEsquecida, aplicarEvento, encerrarEsquecidas, pediuLigacao, pedirLigacaoAutomatico, textoPedidoParaIa, liberadaAte, perguntouPreferencia, depoisDoPedido, soAceitouLigacao, TEXTO_PEDIDO, TEXTO_PEDIDO_ASSESSORIA, TEXTO_ORIENTACAO, TIPO_ORIENTACAO } from '../../api/_wa-ligacao.js';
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

// Conversa antiga em que perguntamos "ligação ou vídeo?" (a pergunta saiu em 24/12): só vale a escolha clara.
const PREF = 'Prefere que a gente te ligue por aqui ou uma reunião por vídeo com alguém da nossa equipe?';
for (const t of ['Ligação', 'pode ligar', 'Prefiro que me liguem', 'por telefone', 'a primeira']) assert.equal(pediuLigacao([t], PREF), true, t);
for (const t of ['Vídeo', 'Meeting', 'reunião', 'chamada de vídeo', 'Sim', 'pode ser', 'tanto faz', 'não me liga']) assert.equal(pediuLigacao([t], PREF), false, t);
assert.equal(pediuLigacao(['Sim'], 'Quer que a gente te ligue por aqui?'), true, 'oferta só de ligação segue aceitando "sim"');
assert.equal(perguntouPreferencia('Vamos falar por vídeo. Posso te ligar?'), false);

// "Sim" por escrito ao pedido (24/12, caso Wyron): só o botão autoriza; orienta uma vez.
const PED = `📞 Pedido de autorização para ligar: “${TEXTO_PEDIDO}”`;
const em = (min) => `2026-12-24T12:${String(min).padStart(2, '0')}:00Z`;
const nos = (min, texto, tipo = 'text') => ({ direcao: 'enviada', tipo, texto, ocorrido_em: em(min) });
const ela = (min, texto) => ({ direcao: 'recebida', tipo: 'text', texto, ocorrido_em: em(min) });
const wyron = [ela(21, 'Sim'), nos(12, PED), ela(11, '[áudio] arruma um jeito de a gente falar')];
assert.deepEqual(depoisDoPedido(wyron), { orientada: false, resposta: { texto: 'Sim', em: em(21) } });
assert.equal(depoisDoPedido([...wyron, nos(22, TEXTO_ORIENTACAO, TIPO_ORIENTACAO)]).orientada, true, 'não repete');
assert.equal(depoisDoPedido([...wyron, nos(22, TEXTO_ORIENTACAO, TIPO_ORIENTACAO), ela(23, 'Sim')]).orientada, true);
assert.equal(depoisDoPedido([...wyron, nos(22, TEXTO_ORIENTACAO, TIPO_ORIENTACAO), nos(40, PED), ela(41, 'pode')]).orientada, false, 'pedido novo, orientação nova');
assert.equal(depoisDoPedido([...wyron, ela(23, '📞 Autorizou a ligação pelo WhatsApp')]), null);
assert.equal(depoisDoPedido([...wyron, ela(23, '📞 Não autorizou a ligação pelo WhatsApp')]), null);
assert.equal(depoisDoPedido([ela(21, 'Sim')]), null, 'sem pedido');
assert.equal(depoisDoPedido([nos(12, PED), ela(13, 'Não precisa ligar')]).resposta, null);
assert.equal(depoisDoPedido([nos(12, PED), nos(14, 'Você já arrematou antes?'), ela(15, 'Sim')]).resposta, null, 'o sim é da outra pergunta');
assert.equal(depoisDoPedido([nos(12, `📞 Pedido de autorização para ligar: “${TEXTO_PEDIDO_ASSESSORIA}”`), ela(13, 'Pode')]).resposta?.texto, 'Pode');
assert.equal(depoisDoPedido([nos(12, PED), ela(13, '[áudio] Sim, pode ligar')]).resposta?.texto, 'Sim, pode ligar');
assert.equal(soAceitouLigacao(['Sim', 'pode ligar'], PED), true);
assert.equal(soAceitouLigacao(['Sim', 'quanto custa a assessoria?'], PED), false);
assert.equal(soAceitouLigacao([], PED), false);
console.log('ok — ligação ativa: eventos, autorização, só Brasil, esquecida, recebida recusada');
