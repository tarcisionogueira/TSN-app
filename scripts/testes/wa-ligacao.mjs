// Ligação ativa pelo WhatsApp (api/_wa-ligacao.js + leitura no webhook).
import assert from 'node:assert/strict';
import { eventosDeLigacao, lerPermissao, telefoneLigavel, textoLigacao, ligacaoEsquecida, aplicarEvento, encerrarEsquecidas } from '../../api/_wa-ligacao.js';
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
console.log('ok — ligação ativa: eventos, autorização, só Brasil, esquecida, recebida recusada');
