/**
 * scripts/testes/veiculo-json-ia.mjs — a resposta da IA do relatório de veículo é lida mesmo com os dois defeitos
 * de formato que já derrubaram relatórios: quebra de linha crua dentro do texto (03/10, Equinox EV) e ASPAS DUPLAS
 * sem escape dentro do parecer (29/11, Montana LS regerada: "JSON inválido, stop=end_turn, 5176 chars" duas vezes,
 * com o parecer citando "Encargos de Administração e Fee Plataforma" das condições do evento).
 */
import assert from 'node:assert/strict';
import { parseJSON } from '../../api/gerar-analise-veiculo.js';

const montana = '{\n  "parecer": "## Montana LS\n\nO edital cobra "Encargos de Administração e Fee Plataforma" por faixa: R$ 1.920.",\n  "recomendacao": "evitar",\n  "custos": [{"item": "IPVA", "valor": 1200}],\n  "encargosFaixa": [{"de": 10000, "ate": 29999.99, "valor": 1920}]\n}';
assert.throws(() => JSON.parse(montana), 'o caso real é JSON inválido');
const r = parseJSON(montana);
assert.ok(r, 'lido');
assert.equal(r.recomendacao, 'evitar');
assert.ok(r.parecer.includes('"Encargos de Administração e Fee Plataforma"'), 'citação preservada no texto');
assert.equal(r.custos[0].valor, 1200);
assert.equal(r.encargosFaixa[0].valor, 1920);
// JSON válido com aspas escapadas não muda
assert.deepEqual(parseJSON(JSON.stringify({ parecer: 'a "b" c', x: [1, { y: 'z' }] })), { parecer: 'a "b" c', x: [1, { y: 'z' }] });
// cerca ```json``` continua aceita
assert.equal(parseJSON('```json\n{"recomendacao": "comprar"}\n```').recomendacao, 'comprar');
console.log('veiculo-json-ia: 3 casos');
