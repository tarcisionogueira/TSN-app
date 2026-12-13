// Comando dos coprodutores (12/12): "próximo lançamento 19/01 às 20h" vira data em Brasília e campanha própria.
import assert from 'node:assert/strict';
import { lerDataDoTexto, formatarLancamento, campanhaDoLancamento, proximoLancamento } from '../../api/_lancamento.js';
const agora = new Date('2026-12-12T23:00:00Z');
const d = lerDataDoTexto('próximo lançamento 19/01 às 20h', agora);
assert.equal(d.toISOString(), '2027-01-19T23:00:00.000Z');
assert.equal(formatarLancamento({ data: d.toISOString() }).extenso, 'terça-feira, 19 de janeiro, às 20h');
assert.equal(campanhaDoLancamento({ data: d.toISOString() }), 'lanc-20270119');
assert.equal(lerDataDoTexto('proximo lancamento 26/01/2027 20:30', agora).toISOString(), '2027-01-26T23:30:00.000Z');
assert.equal(lerDataDoTexto('próximo lançamento 31/02', agora), null);
assert.equal(lerDataDoTexto('próximo lançamento em breve', agora), null);
// O de 15/12 mantém a campanha genérica (os leads já existem com ela).
assert.equal(campanhaDoLancamento({ data: '2026-12-15T23:00:00.000Z' }), 'lancamento');
// Condição especial vale até 22/12, mas depois da palestra ela NÃO é mais "o próximo lançamento" (13/12).
const l15 = { titulo: 'x', data: '2026-12-15T23:00:00.000Z', fecha_em: '2026-12-23T02:59:00.000Z', ativo: true };
assert.equal(proximoLancamento([l15], new Date('2026-12-15T22:00:00Z')), l15);
assert.equal(proximoLancamento([l15], new Date('2026-12-16T01:00:00Z')), null);
console.log('lancamento-data-do-texto: ok');
