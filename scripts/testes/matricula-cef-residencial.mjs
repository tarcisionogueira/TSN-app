// npm run testar:matricula-cef — matrícula da Caixa: captura pelo celular e leitura pela NOSSA cópia (23/12).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { urlMatricula, desfecho } from '../matricula-cef-residencial.mjs';

assert.equal(urlMatricula('ba', '8444404911731'), 'https://venda-imoveis.caixa.gov.br/editais/matricula/BA/8444404911731.pdf');
assert.equal(urlMatricula('', '8444404911731'), null);
assert.equal(urlMatricula('BA', ''), null);
const pdf = Buffer.concat([Buffer.from('%PDF-1.4'), Buffer.alloc(6000)]);
assert.equal(desfecho(200, pdf), 'pdf');
assert.equal(desfecho(200, Buffer.from('<html>desafio</html>'.repeat(400))), 'sem_acesso', 'página de desafio nunca vira matrícula');
assert.equal(desfecho(403, null), 'sem_acesso');
assert.equal(desfecho(302, null), 'sem_acesso');
assert.equal(desfecho(404, null), 'nao_publicada', 'só o 404 é definitivo');

const ler = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
// `hdniip` é obrigatório no banco: sem ele o pedido voltava 400 e ninguém via.
for (const m of ler('api/gerar-analise.js').matchAll(/cef_matricula_fila[^\n]*body: JSON\.stringify\(\{[^\n]*/g)) assert.match(m[0], /hdniip/);
// O CHECK da fila não aceita 'parcial': gravar isso falhava calado e o lote voltava para sempre (179 tentativas).
assert.doesNotMatch(ler('scripts/captura-matricula-cef.mjs'), /'ok' : 'parcial'/);
assert.match(ler('scripts/celular-tarefas.mjs'), /drenarMatriculasCef\(\)/);
assert.match(ler('api/_edital-extrato.js'), /nossaCopia,\n/, 'a nossa cópia é lida antes do link da Caixa');
console.log('✓ matrícula da Caixa: todos os casos passaram');
