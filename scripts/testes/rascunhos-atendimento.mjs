// Rascunho por conversa do Atendimento (14/12, arena): cada conversa guarda o próprio texto, vence em 7 dias, máx. 60.
import assert from 'node:assert/strict';
import { lerRascunho, salvarRascunho } from '../../src/utils/rascunhos.js';
const mem = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };
const a = mem(); const t0 = 1_000_000;
salvarRascunho('felipe', 'oi Felipe', a, t0);
salvarRascunho('junior', 'oi Júnior', a, t0);
assert.equal(lerRascunho('felipe', a, t0), 'oi Felipe');
assert.equal(lerRascunho('junior', a, t0), 'oi Júnior');
assert.equal(lerRascunho('outro', a, t0), '', 'conversa sem rascunho vem vazia');
salvarRascunho('felipe', '   ', a, t0);
assert.equal(lerRascunho('felipe', a, t0), '', 'texto vazio apaga o rascunho');
assert.equal(lerRascunho('junior', a, t0 + 8 * 86400000), '', 'vence em 7 dias');
const b = mem(); for (let i = 0; i < 70; i++) salvarRascunho(`c${i}`, `t${i}`, b, t0 + i);
assert.equal(lerRascunho('c69', b, t0 + 70), 't69'); assert.equal(lerRascunho('c0', b, t0 + 70), '', 'corta os mais antigos acima de 60');
const quebrado = { getItem: () => '{nao é json', setItem: () => {} };
assert.equal(lerRascunho('x', quebrado), '', 'armazenamento ilegível não quebra a tela');
console.log('ok rascunhos-atendimento');
