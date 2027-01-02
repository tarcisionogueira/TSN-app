// O vigia avisa só o que está quebrado AGORA na main, uma vez por rotina.
import assert from 'node:assert/strict';
import { rotinasFalhando } from '../vigia-falhas-ci.mjs';
const run = (arq, conclusion, h, event = 'schedule') => ({ path: `.github/workflows/${arq}`, name: arq, status: 'completed', conclusion, event, created_at: new Date(Date.UTC(2027, 0, 1, h)).toISOString() });
const nomes = (rs, f) => rotinasFalhando(rs, f).map((r) => r.name);
assert.deepEqual(nomes([run('a.yml', 'failure', 1), run('a.yml', 'failure', 2)]), ['a.yml'], 'repetida vira uma');
assert.deepEqual(nomes([run('a.yml', 'success', 3), run('a.yml', 'failure', 2)]), [], 'já corrigida não avisa');
assert.deepEqual(nomes([run('a.yml', 'failure', 3), run('a.yml', 'success', 2)]), ['a.yml'], 'voltou a falhar avisa');
assert.deepEqual(nomes([run('recon-x.yml', 'failure', 1), run('testes.yml', 'failure', 1)]), ['testes.yml'], 'recon fora, testes dentro');
assert.deepEqual(nomes([run('a.yml', 'cancelled', 1), run('b.yml', 'cancelled', 1, 'push')]), ['a.yml'], 'cancelado só na agenda');
assert.deepEqual(nomes([run('a.yml', 'failure', 1)], () => true), [], 'quem já avisa fica fora');
console.log('✓ vigia-falhas-ci');
