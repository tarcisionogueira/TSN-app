// #633 (13/12): link de curso dos modelos do WhatsApp ganha o código da oferta de campanha aberta.
import assert from 'node:assert/strict';
import { sufixoComOferta } from '../../api/_wa-modelo-meta.js';

const ID = '76a935f1-6a1c-4d87-bc20-33b1699db330';
const OF = [{ codigo: 'PALESTRA-PPA7D', produto_id: ID }];
const base = `p/curso/${ID}?utm_source=whatsapp&utm_medium=modelo`;

assert.equal(sufixoComOferta(base, OF), `${base}&oferta=PALESTRA-PPA7D`);
assert.equal(sufixoComOferta(`p/curso/${ID}`, OF), `p/curso/${ID}?oferta=PALESTRA-PPA7D`);
// já tem código: não mexe (equipe escolheu)
assert.equal(sufixoComOferta(`${base}&oferta=OUTRA`, OF), `${base}&oferta=OUTRA`);
// sem campanha aberta / outro produto / outro link: intacto
assert.equal(sufixoComOferta(base, []), base);
assert.equal(sufixoComOferta('p/curso/00000000-0000-0000-0000-000000000000?x=1', OF), 'p/curso/00000000-0000-0000-0000-000000000000?x=1');
assert.equal(sufixoComOferta('live/aula-15-12', OF), 'live/aula-15-12');
assert.equal(sufixoComOferta('', OF), '');
console.log('ok: modelo-wa-oferta-no-link');
