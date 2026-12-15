// Rajada do Realtime vira poucas recargas, e a última mudança nunca se perde (15/12).
import assert from 'node:assert/strict';
import { recarregaAgrupada } from '../../src/utils/recarregaAgrupada.js';
const dorme = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0; const p = recarregaAgrupada(() => { n++; }, 100, 10);
for (let i = 0; i < 200; i++) p();
await dorme(40); assert.equal(n, 1);
p(); p(); await dorme(30); assert.equal(n, 1); await dorme(120); assert.equal(n, 2);
p(); p.cancelar(); await dorme(150); assert.equal(n, 2);
console.log('recarrega-agrupada: ok');
