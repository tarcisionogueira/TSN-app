// Lista numerada só de perguntas não pode virar "1. 2. 3." (Regina, 28/12). Sem rede.
import assert from 'node:assert/strict';
import { semMarcadorVazio } from '../../api/_wa-texto.js';
import { semPerguntas } from '../../api/_wa-agenda.js';
const lista = 'Certo!\n\n1. Qual cidade?\n2. Para morar ou investir?\n3. Qual a reserva?\n\nQuando quiser marcar, me diga.';
assert.equal(semPerguntas(lista), 'Certo!\n\nQuando quiser marcar, me diga.');
assert.equal(semPerguntas('1. Qual cidade?\n2. Morar?'), '', 'vazio cai no texto padrão de quem chama');
assert.equal(semPerguntas('- Qual cidade?\n• E o bairro?\nCombinado.'), 'Combinado.');
// O que tem texto fica igual, inclusive número, data, valor e lista de verdade.
for (const t of ['1. Leia o edital.\n2. Confira a matrícula.', 'Reunião em 04/01.\n10h', 'São R$ 997.\n12x de R$ 103,12', '- Edital\n- Matrícula']) assert.equal(semMarcadorVazio(t), t);
console.log('✓ lista sem texto não chega à pessoa');
