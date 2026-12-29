/** 24/12, Sidney: a IA disse "domingo, 28/12" (era segunda), pelo calendário de 2025, e insistiu depois de corrigida. */
import assert from 'node:assert/strict';
import { corrigirDiaData, calendarioCurto, limparTextoAgenda } from '../../api/_wa-agenda.js';
import { textoTom } from '../../api/_wa-fluxo.js';
const T = Date.parse('2026-12-24T20:28:00-03:00');
const c = (t, falas = []) => corrigirDiaData(t, falas, T);
// Com o dia dito pela pessoa, a data é que estava errada.
assert.equal(c('Hoje é quinta-feira, 24/12. O domingo que vem é 28/12.', ['Domingo as 16 horas']), 'Hoje é quinta-feira, 24/12. O domingo que vem é 27/12.');
assert.equal(c('Você quer domingo, 29/12?', ['domingo domingo']), 'Você quer domingo, 27/12?');
// Sem isso, vale a data.
assert.equal(c('Domingo, 28/12 ou Segunda, 29/12'), 'Segunda-feira, 28/12 ou Terça-feira, 29/12');
assert.equal(c('O leilão é na segunda-feira, 27/01.'), 'O leilão é na quarta-feira, 27/01.');
assert.equal(c('Dia 27/01/2027 (segunda-feira)'), 'Dia 27/01/2027 (quarta-feira)');
// O que está certo, ou não é dia da semana, não muda.
for (const t of ['segunda-feira (28/12), às 16h', 'segunda 28/12, terça 29/12, quarta 30/12', 'segunda-feira (04/01) às 9h ou às 15h; terça-feira (05/01) às 9h',
  'A primeira praça é 10/02 e a segunda, 27/02.', 'Segunda praça em 27/02', 'https://x.com/domingo/28/12', 'Entrada em 3/4 do valor', '31/02, segunda', '']) assert.equal(c(t), t, t);
assert.match(calendarioCurto(T), /^sexta 25\/12, sábado 26\/12, domingo 27\/12, segunda 28\/12, .*quinta 07\/01$/);
assert.match(textoTom([], T), /domingo 27\/12, segunda 28\/12/);
// Grade de horários inventada sai mesmo quando a conversa ainda não é sobre a reunião; data de praça fica.
assert.equal(limparTextoAgenda('Opções disponíveis:\n\nDomingo, 28/12: 10h, 11h, 14h', null, { estrito: false }).tirou, 'horario');
assert.equal(limparTextoAgenda('1ª praça 10/02 às 10h e 2ª praça 20/02 às 14h.', null, { estrito: false }).tirou, null);
console.log('✓ dia da semana e data');
