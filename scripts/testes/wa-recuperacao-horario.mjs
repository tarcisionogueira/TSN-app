/** 28/12: a fila individual sai das 9h às 20h; à noite, só a linha marcada para depois das 20h do mesmo dia, até as 23h. */
import assert from 'node:assert/strict';
import { porQueNao } from '../../api/_wa-recuperacao.js';
const t = (s) => Date.parse(`2026-12-${s}:00-03:00`);
const conv = { ultima_msg_deles_em: '2026-12-27T22:57:00-03:00' };
const l = (apos) => ({ criado_em: '2026-12-28T21:00:00-03:00', enviar_apos: apos && new Date(t(apos)).toISOString() });
assert.equal(porQueNao(l('28T21:10'), conv, t('28T21:15')), null);
assert.equal(porQueNao(l(null), conv, t('28T21:15')), 'espera', 'sem marcação, a noite segue fechada');
assert.equal(porQueNao(l('28T09:00'), conv, t('28T21:15')), 'espera', 'marcada para a manhã não sai à noite');
assert.equal(porQueNao(l('28T21:10'), conv, t('28T22:56')), 'janela de 24 h fechada');
const viva = { ultima_msg_deles_em: '2026-12-28T20:59:00-03:00' };
assert.equal(porQueNao(l('28T21:10'), viva, t('28T23:01')), 'espera');
assert.equal(porQueNao(l('28T21:10'), viva, t('29T08:30')), 'espera', 'não herda a exceção no dia seguinte');
assert.equal(porQueNao(l('28T21:10'), viva, t('29T09:10')), null);
assert.equal(porQueNao(l('29T07:00'), viva, t('29T07:05')), null, 'exceção da manhã continua');
assert.equal(porQueNao(l('28T21:10'), { ...viva, optout_em: 'x' }, t('28T21:15')), 'pediu para sair');
console.log('✓ horário da fila individual');
