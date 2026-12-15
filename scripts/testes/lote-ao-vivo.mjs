// Lote do evento ao vivo e rótulo "Nome" em modelo criado direto na Meta (15/12). Sem rede.
import assert from 'node:assert/strict';
import { loteDaSala, variaveisDaPessoa } from '../../api/_wa-lotes.js';
import { paraTela } from '../../api/_wa-modelo-meta.js';
const t = { name: 'criado_na_meta', components: [{ type: 'BODY', text: 'Oi, {{1}}! Estamos AO VIVO agora! 🔴\n\nEntre pelo link: {{2}}\n\nNos primeiros minutos.' }] };
const { rotulos } = paraTela(t);
assert.deepEqual(rotulos, ['Nome', 'Link (cole o endereço completo)']);
assert.deepEqual(variaveisDaPessoa(['Investidor', 'x'], rotulos, 'MARIA DA SILVA'), ['Maria', 'x']);
assert.deepEqual(variaveisDaPessoa(['Investidor', 'x'], rotulos, '🏡'), ['Investidor', 'x']);
assert.deepEqual(paraTela({ name: 'y', components: [{ type: 'BODY', text: 'O leilão é {{1}}.' }] }).rotulos, ['Variável 1']);
const cfg = { sala: 'https://cutt.ly/abc123', de: '2026-12-15T22:50:00Z', fim: '2026-12-16T00:00:00Z' };
const v = ['Ana', 'https://cutt.ly/abc123'];
assert.equal(loteDaSala(v, cfg, Date.parse('2026-12-15T23:20:00Z')), 'ao_vivo');
assert.equal(loteDaSala(v, cfg, Date.parse('2026-12-15T23:45:00Z')), 'vencido');
assert.equal(loteDaSala(v, cfg, Date.parse('2026-12-16T12:00:00Z')), 'vencido');
assert.equal(loteDaSala(['Ana', 'outro'], cfg, Date.parse('2026-12-15T23:20:00Z')), null);
assert.equal(loteDaSala(v, null), null);
console.log('lote-ao-vivo: ok');
// Três trabalhadores sobre a mesma fila: cada item uma vez só, mesmo com um deles parando no meio.
const vistos = []; const fila = Array.from({ length: 30 }, (_, i) => i).entries();
await Promise.all([1, 2, 3].map(async (k) => { for (const [, it] of fila) { vistos.push(it); await new Promise((r) => setTimeout(r, 1)); if (k === 1) break; } }));
assert.deepEqual([...vistos].sort((a, b) => a - b), Array.from({ length: 30 }, (_, i) => i));
