// 14/12 (dono): lembrete da palestra pelo WhatsApp SÓ dentro da janela de 24 h (texto livre, sem custo).
import assert from 'node:assert/strict';
import { lembreteWaDevido, textoLembreteWa, falouDaPalestra, lembrarPalestraWa } from '../../api/_palestra-lembrete-wa.js';

const ev = { data: '2026-12-15T23:00:00.000Z', campanha: 'c1', titulo: 'Palestra X', hora: '20h', diaSemana: 'terça-feira', dia: '15/12', grupo: 'https://chat.whatsapp.com/G' };
const ms = (iso) => Date.parse(iso);
const conv = (ult, extra = {}) => ({ telefone: '5511999990000', nome: 'Ana Souza', canal: 'oficial', ultima_msg_deles_em: ult, ...extra });

// No dia, 9h de Brasília (12h UTC), pessoa escreveu ontem às 14h Brasília: janela aberta → 'dia'.
assert.equal(lembreteWaDevido({ conv: conv('2026-12-14T17:00:00Z'), ev, agoraMs: ms('2026-12-15T12:00:00Z') }), 'dia');
// Janela fechada (escreveu há 25 h) → nada: custaria.
assert.equal(lembreteWaDevido({ conv: conv('2026-12-14T11:00:00Z'), ev, agoraMs: ms('2026-12-15T12:00:00Z') }), null);
// Madrugada → nada.
assert.equal(lembreteWaDevido({ conv: conv('2026-12-15T05:00:00Z'), ev, agoraMs: ms('2026-12-15T09:00:00Z') }), null);
// Véspera, janela fechando em 30 min → 'vespera'; véspera com janela larga → espera o dia.
assert.equal(lembreteWaDevido({ conv: conv('2026-12-13T17:30:00Z'), ev, agoraMs: ms('2026-12-14T17:00:00Z') }), 'vespera');
assert.equal(lembreteWaDevido({ conv: conv('2026-12-14T16:00:00Z'), ev, agoraMs: ms('2026-12-14T17:00:00Z') }), null);
// Janela que fecha de madrugada (02h Brasília): vai entre 20h e 21h da véspera; às 19h ainda espera.
assert.equal(lembreteWaDevido({ conv: conv('2026-12-14T05:00:00Z'), ev, agoraMs: ms('2026-12-14T23:30:00Z') }), 'vespera');
assert.equal(lembreteWaDevido({ conv: conv('2026-12-14T05:00:00Z'), ev, agoraMs: ms('2026-12-14T22:00:00Z') }), null);
// Janela que alcança o dia: na véspera às 20h não manda, espera o dia.
assert.equal(lembreteWaDevido({ conv: conv('2026-12-14T20:00:00Z'), ev, agoraMs: ms('2026-12-14T23:30:00Z') }), null);
// Já lembrado neste lançamento, descadastrado, outro canal, ou a 5 min do início → nada.
assert.equal(lembreteWaDevido({ conv: conv('2026-12-15T15:00:00Z', { palestra_lembrete_wa: 'c1' }), ev, agoraMs: ms('2026-12-15T18:00:00Z') }), null);
assert.equal(lembreteWaDevido({ conv: conv('2026-12-15T15:00:00Z', { optout_em: '2026-12-01' }), ev, agoraMs: ms('2026-12-15T18:00:00Z') }), null);
assert.equal(lembreteWaDevido({ conv: conv('2026-12-15T15:00:00Z', { canal: 'qr' }), ev, agoraMs: ms('2026-12-15T18:00:00Z') }), null);
assert.equal(lembreteWaDevido({ conv: conv('2026-12-15T15:00:00Z'), ev, agoraMs: ms('2026-12-15T22:55:00Z') }), null);

assert.ok(falouDaPalestra(['Oi! Quero garantir minha vaga na palestra de terça.']));
assert.ok(!falouDaPalestra(['quero casa em BH']));
const t = textoLembreteWa(conv('x'), ev, ms('2026-12-15T12:00:00Z'));
assert.match(t, /^Oi, Ana! .*é hoje, às 20h/); assert.match(t, /chat\.whatsapp\.com\/G/);
assert.match(textoLembreteWa(conv('x'), ev, ms('2026-12-14T17:00:00Z')), /é amanhã/);
assert.match(textoLembreteWa(conv('x'), { ...ev, sala: 'https://youtu.be/s' }, ms('2026-12-15T12:00:00Z')), /link da sala: https:\/\/youtu\.be\/s/);
assert.match(textoLembreteWa({ nome: 'jg987@gmail.com' }, ev, ms('2026-12-15T12:00:00Z')), /^Oi! /);

// Rodada: reivindica antes de enviar; falha devolve a marca; quem não falou da palestra fica de fora.
const chamadas = [];
const base = [conv('2026-12-14T17:00:00Z'), conv('2026-12-14T17:00:00Z', { telefone: '5511888880000' })];
const sb = async (m, path, body) => {
  chamadas.push([m, path.split('?')[0], body]);
  if (m === 'GET' && path.startsWith('wa_conversas')) return base;
  if (m === 'GET' && path.startsWith('wa_mensagens')) return path.includes('5511999990000') ? [{ texto: 'quero a vaga' }] : [{ texto: 'oi' }];
  if (m === 'PATCH') return [{ telefone: 'x' }];
  return [];
};
const enviados = [];
const r = await lembrarPalestraWa({ sb, ev, agoraMs: ms('2026-12-15T12:00:00Z'), enviar: async (tel) => { enviados.push(tel); return 'wamid'; } });
assert.deepEqual(enviados, ['5511999990000']); assert.ok(chamadas.some(([m, , b]) => m === 'PATCH' && b?.grupo_convidado_link === ev.grupo), 'o link no lembrete conta como convite'); assert.equal(r.lembretes_palestra, 1);
const r2 = await lembrarPalestraWa({ sb, ev, agoraMs: ms('2026-12-15T12:00:00Z'), enviar: async () => { throw new Error('Meta 400'); } });
assert.equal(r2.lembretes_falha, 1);
assert.ok(chamadas.some(([m, , b]) => m === 'PATCH' && b && b.palestra_lembrete_wa === null), 'falha devolve a marca');
console.log('ok — lembrete da palestra no WhatsApp: só na janela de 24 h, uma vez por lançamento, das 8h às 21h');

// 15/12: quem acabou de escrever não recebe o lembrete por cima da resposta da IA; perto da hora recebe.
assert.equal(lembreteWaDevido({ conv: conv('2026-12-15T12:00:00Z'), ev, agoraMs: ms('2026-12-15T12:01:00Z') }), null);
assert.equal(lembreteWaDevido({ conv: conv('2026-12-15T12:00:00Z'), ev, agoraMs: ms('2026-12-15T14:01:00Z') }), 'dia');
assert.equal(lembreteWaDevido({ conv: conv('2026-12-15T21:30:00Z'), ev, agoraMs: ms('2026-12-15T22:00:00Z') }), 'dia');
assert.equal(lembreteWaDevido({ conv: conv('2026-12-15T21:55:00Z'), ev, agoraMs: ms('2026-12-15T22:00:00Z') }), null);
for (const n of ['Deus é maior', 'corretor imobiliário', '🫡', 'x@y.com']) assert.match(textoLembreteWa({ nome: n }, ev, ms('2026-12-15T12:00:00Z')), /^Oi! /, n);
