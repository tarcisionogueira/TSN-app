// Recuperação de venda e nova transmissão (15/12). Sem rede.
import assert from 'node:assert/strict';
import { textoEncontroAssessoria, replayVigente, textoReplayParaIa, filtroReplay, porQueNao, enviarRecuperacoes, disseSimAoConvite, naoViuNoConvite, respondeAoConviteDaIa } from '../../api/_wa-recuperacao.js';
import { respostaDoBotao } from '../../api/_wa-fluxo.js';
const cfg = { ativo: true, marca: 'r', ate: '2026-12-20T02:59:00Z', novos_desde: '2026-12-16T00:00:00Z' };
const t = (s) => Date.parse(s);
assert.ok(replayVigente(cfg, t('2026-12-16T12:00Z'))); assert.equal(replayVigente(cfg, t('2026-12-21T12:00Z')), null); assert.equal(replayVigente({ ...cfg, ativo: false }), null); assert.equal(replayVigente(null), null);
assert.match(textoReplayParaIa(cfg), /NÃO invente data/); assert.match(textoReplayParaIa({ ...cfg, quando: 'quinta, às 20h' }), /quinta, às 20h/);
assert.ok(!textoReplayParaIa(cfg, { replay_interesse_em: 'x' }).includes('[[REPLAY]]')); assert.equal(textoReplayParaIa(null), '');
// 16/12, dono: quem participou não é convidado de novo (mesma palestra gravada).
assert.match(textoReplayParaIa(cfg, { palestra_assistiu_em: 'x' }), /JÁ PARTICIPOU/); assert.ok(!/pergunte se quer receber/.test(textoReplayParaIa(cfg, { palestra_assistiu_em: 'x' })));
assert.equal(filtroReplay({}), ''); assert.match(filtroReplay({ publico: 'replay', novos_desde: cfg.novos_desde }), /replay_interesse_em\.not\.is\.null.*origem\.not\.is\.null/);
const l = { id: 1, telefone: '1', texto: 'oi', criado_em: '2026-12-16T02:40:00Z' };
const c = { canal: 'oficial', ultima_msg_deles_em: '2026-12-15T23:30:00Z' };
assert.equal(porQueNao(l, c, t('2026-12-16T13:00Z')), null); assert.equal(porQueNao(l, c, t('2026-12-16T11:00Z')), 'espera'); assert.match(porQueNao(l, c, t('2026-12-16T23:40Z')), /janela/);
assert.match(porQueNao(l, { ...c, ultima_msg_deles_em: '2026-12-16T10:00Z' }, t('2026-12-16T13:00Z')), /voltou/); assert.match(porQueNao(l, { ...c, optout_em: 'x' }, t('2026-12-16T13:00Z')), /sair/); assert.equal(porQueNao(l, { ...c, palestra_assistiu_em: 'x' }, t('2026-12-16T13:00Z')), 'já participou da palestra');
const conv16 = [{ texto: 'Se tiver interesse, é só responder SIM que eu garanto a sua vaga e te mando o link.' }];
for (const f of ['SIM', 'sim, quero', 'Quero', 'Sim!', 'tenho interesse']) assert.ok(disseSimAoConvite(conv16, [f]), f);
for (const f of ['não', 'simples assim?', 'quero não', 'já assisti']) assert.ok(!disseSimAoConvite(conv16, [f]), f);
assert.ok(!disseSimAoConvite([{ texto: 'outra' }], ['sim']));
const marcia = [{ texto: 'Ainda esta semana ela será transmitida de novo. Se quiser, eu te mando o link por aqui.' }];
for (const f of ['Ok', 'pode mandar', 'manda']) assert.ok(disseSimAoConvite(marcia, [f]), f);
const geo = [{ texto: 'Oi, Geovane! Você conseguiu ver a palestra de ontem até o fim? Se não deu, é só responder SIM que eu garanto a sua vaga.' }];
for (const f of ['Não', 'não consegui', 'Nao deu.']) assert.ok(naoViuNoConvite(geo, [f]), f);
for (const f of ['não tenho interesse', 'sim']) assert.ok(!naoViuNoConvite(geo, [f]), f);
assert.ok(!naoViuNoConvite(marcia, ['não']), 'sem a pergunta "conseguiu"');
assert.ok(respondeAoConviteDaIa([{ autor: 'ia', ...geo[0] }])); assert.ok(!respondeAoConviteDaIa([{ autor: 'equipe', ...geo[0] }])); assert.ok(!respondeAoConviteDaIa([{ autor: 'ia', texto: 'oi' }])); assert.ok(!disseSimAoConvite(null, ['sim']));
// marcada para 7h sai às 7h; não antes.
assert.equal(porQueNao({ ...l, enviar_apos: '2026-12-16T10:00Z' }, c, t('2026-12-16T10:01Z')), null); assert.equal(porQueNao({ ...l, enviar_apos: '2026-12-16T10:00Z' }, c, t('2026-12-16T09:30Z')), 'espera');
const estado = { 1: 'liberado', 2: 'liberado' }; const foi = [];
const sb = async (m, p, b) => {
  if (p.startsWith('wa_recuperacao?situacao')) return [1, 2].filter((i) => estado[i] === 'liberado').map((i) => ({ ...l, id: i, telefone: String(i) }));
  if (m === 'GET') return [{ ...c }];
  if (m === 'PATCH') { const i = p.match(/id=eq\.(\d)/)[1]; if (p.includes('situacao=eq.liberado') && estado[i] !== 'liberado') return []; estado[i] = b.situacao; return [{ id: i }]; }
  return null;
};
const enviar = async (tel) => { if (tel === '2') throw new Error('meta'); foi.push(tel); return 'w'; };
assert.deepEqual(await enviarRecuperacoes({ sb, enviar, agoraMs: t('2026-12-16T13:00Z') }), { enviadas: 1, puladas: 0, falhas: 1 });
await enviarRecuperacoes({ sb, enviar, agoraMs: t('2026-12-16T13:01Z') }); assert.deepEqual(foi, ['1'], 'não repete'); assert.equal(estado[2], 'erro');
const nossas = [{ autor: 'equipe', texto: 'Estamos AO VIVO\n\n[Já entrei · Agora não]' }];
assert.match(respostaDoBotao({ falas: ['Agora não'], nossas, replay: cfg }).texto, /transmitida de novo.*link por aqui/); assert.equal(respostaDoBotao({ falas: ['Agora não'], nossas }).acao, 'agora_nao');
const ses = { ...cfg, sessoes: ['2026-12-16T23:00:00Z', '2026-12-17T23:00:00Z'] };
assert.equal(replayVigente(ses, t('2026-12-16T13:00Z')).quando, 'hoje (16/12), às 20h'); assert.equal(replayVigente(ses, t('2026-12-16T13:00Z')).reserva, 'amanhã (17/12), às 20h');
assert.match(textoReplayParaIa(replayVigente(ses, t('2026-12-16T13:00Z'))), /Só se a pessoa disser que não pode.*amanhã \(17\/12\)/);
assert.equal(replayVigente(ses, t('2026-12-17T01:00Z')).quando, 'amanhã (17/12), às 20h', 'depois da 1ª, ainda dia 16 em Brasília');
assert.equal(replayVigente(ses, t('2026-12-17T13:00Z')).quando, 'hoje (17/12), às 20h');
assert.equal(replayVigente(ses, t('2026-12-18T00:30Z')), null, 'as duas acabaram');
// 16/12 (Marcos): sessão no ar + quem assistiu e depois pediu para rever.
{
  const noAr = replayVigente(ses, t('2026-12-16T23:00:30Z'));
  assert.equal(noAr.agoraNaSessao, true); assert.equal(replayVigente(ses, t('2026-12-16T13:00Z')).agoraNaSessao, false);
  const marcos = { palestra_assistiu_em: '2026-12-15T23:00:00Z', replay_interesse_em: '2026-12-16T12:05:31Z' };
  const txt = textoReplayParaIa(noAr, marcos);
  assert.ok(!/JÁ PARTICIPOU/.test(txt), 'pediu para rever depois de assistir: não cai na regra de quem já participou');
  assert.match(txt, /ACONTECENDO AGORA/); assert.match(txt, /não fale em "ontem"/);
  assert.match(textoReplayParaIa(noAr, { palestra_assistiu_em: '2026-12-16T23:10:00Z', replay_interesse_em: '2026-12-16T12:00:00Z' }), /JÁ PARTICIPOU/, 'assistiu depois do pedido = já participou');
}
console.log('wa-recuperacao: ok');

{ const enc = { quando: 'neste sábado (19/12), às 10h', ate: '2026-12-19T14:00:00Z' };
  assert.match(textoEncontroAssessoria(enc, null, t('2026-12-16T15:00Z')), /FOCO.*CURSO.*sábado \(19\/12\).*REUNIÃO COM O ESPECIALISTA/);
  assert.match(textoEncontroAssessoria({ ...enc, agenda: 'https://cal/x' }, null, t('2026-12-16T15:00Z')), /https:\/\/cal\/x/);
  assert.equal(textoEncontroAssessoria(enc, null, t('2026-12-19T15:00Z')), ''); assert.equal(textoEncontroAssessoria(enc, { role: 'assessorado' }, t('2026-12-16T15:00Z')), '');
  assert.equal(textoEncontroAssessoria(null), '');
  { const ag = { ...enc, agenda: 'https://cal/x', agenda_ate: '2026-12-24T21:00:00Z' };
    const depois = textoEncontroAssessoria(ag, null, t('2026-12-21T12:00Z'));
    assert.match(depois, /https:\/\/cal\/x/); assert.match(depois, /SÓ para quem já contou as quatro coisas/); assert.doesNotMatch(depois, /sábado/);
    assert.equal(textoEncontroAssessoria(ag, null, t('2026-12-25T12:00Z')), ''); } console.log('encontro assessoria: ok'); }
