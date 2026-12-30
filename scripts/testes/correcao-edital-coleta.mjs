// A coleta não apaga a 2ª praça conferida no edital — e o site continua vencendo quando traz informação nova (30/12).
import assert from 'node:assert/strict';
import { aplicarCorrecaoEdital, protegerCorrecoes } from '../lib/correcao-edital.mjs';

const D1 = '2027-02-22T11:00:00-03:00', D2 = '2027-02-23T11:00:00-03:00';
const prev = { fonte_id: 'b1', data_leilao: D1, data_leilao_2: '2027-02-23T14:00:00+00:00', valor_minimo: '500000', valor_minimo_2: '250000.00',
  correcao_edital: { data_leilao_2: { de: null, para: D2 }, valor_minimo_2: { de: null, para: 250000 } } };
const site = (x = {}) => ({ fonte_id: 'b1', data_leilao: D1, data_leilao_2: null, valor_minimo: 500000, valor_minimo_2: null, ...x });
const roda = (x, p = prev) => { const r = aplicarCorrecaoEdital(site(x), p); return [r.data_leilao_2, r.valor_minimo, r.valor_minimo_2]; };

assert.deepEqual(roda(), [D2, 500000, 250000], 'site calado: mantém o conferido');
assert.deepEqual(roda({ data_leilao: '2027-02-23T11:00:00-03:00', valor_minimo: 250000 }), [null, 250000, null], 'site já na 2ª praça: site vence');
assert.deepEqual(roda({ data_leilao: '2027-05-10T11:00:00-03:00' }), [null, 500000, null], 'remarcado: site vence');
assert.deepEqual(roda({ data_leilao_2: '2027-03-01T11:00:00-03:00', valor_minimo_2: 300000 }), ['2027-03-01T11:00:00-03:00', 500000, 300000], 'outra 2ª praça: site vence');
assert.deepEqual(roda({ valor_minimo: 400000 }), [D2, 400000, null], 'lance da 1ª mudou: lance antigo da 2ª não vale');
assert.deepEqual(roda({}, { ...prev, data_leilao_2: null, valor_minimo_2: null }), [null, 500000, null], 'o site já venceu antes: não ressuscita');
assert.deepEqual(roda({ data_leilao_2: D2 }), [D2, 500000, 250000], 'mesma data, sem lance: completa o lance');

// Canoas: o site mostrava o lance da 2ª no lugar do da 1ª. Data sem hora.
const canoas = { data_leilao: '2027-04-13', data_leilao_2: '2027-04-20T13:00:00+00:00', valor_minimo: 250000, valor_minimo_2: 125000,
  correcao_edital: { data_leilao_2: { de: null, para: '2027-04-20T10:00:00-03:00' }, valor_minimo: { de: 125000, para: 250000 }, valor_minimo_2: { de: null, para: 125000 } } };
assert.deepEqual(roda({ data_leilao: '2027-04-13', valor_minimo: 125000 }, canoas), ['2027-04-20T10:00:00-03:00', 250000, 125000]);
assert.deepEqual(roda({ data_leilao: '2027-04-20', valor_minimo: 125000 }, canoas), [null, 125000, null], 'na 2ª praça o lance do site é o certo');

// Regra antiga (só lance, 07/10) intacta; sem correção, nada muda.
const soLance = { data_leilao: '2027-01-01', correcao_edital: { valor_minimo: { de: 100, para: 80 } } };
assert.equal(roda({ valor_minimo: 100 }, soLance)[1], 80);
assert.equal(roda({ valor_minimo: 90 }, soLance)[1], 90);
assert.deepEqual(roda({}, { correcao_edital: null }), [null, 500000, null]);

const banco = (resp) => ({ from: () => ({ select: () => ({ in: () => ({ not: async () => resp }) }) }) });
let rows = [site(), site({ fonte_id: 'outro' })];
assert.deepEqual(await protegerCorrecoes(banco({ data: [prev], error: null }), rows), { protegidos: 1, semLeitura: 0 });
assert.equal(rows[0].valor_minimo_2, 250000); assert.equal(rows[1].data_leilao_2, null);
rows = [site()];
assert.equal((await protegerCorrecoes(banco({ data: null, error: { message: 'timeout' } }), rows, { espera: 0 })).semLeitura, 1);
assert.ok(!('data_leilao_2' in rows[0]) && !('valor_minimo_2' in rows[0]), 'sem leitura: não grava o vazio');
console.log('✅ correção do edital × coleta: ok');
