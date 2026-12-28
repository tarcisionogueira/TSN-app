// Bairro escolhido na busca não some ao voltar do imóvel (caso real de 28/12).
import assert from 'node:assert/strict';
import { cidadeSaiu, podarBairros, gruposForaDaLista } from '../../src/utils/bairrosFiltro.js';

const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const A = { estado: 'SP', cidades: ['Taubaté'] };
const grupos = [{ label: 'Registro', chave: 'registro', valores: ['Registro', 'REGISTRO'], count: 11 }];

// Remontagem (voltar/F5) e filtro salvo aplicado: mesma cidade → nada é descartado.
assert.equal(cidadeSaiu(A, { ...A }), false);
assert.equal(cidadeSaiu({ estado: '', cidades: [] }, A), false);
// Acrescentar cidade preserva; tirar cidade ou trocar estado descarta.
assert.equal(cidadeSaiu(A, { estado: 'SP', cidades: ['Taubaté', 'Tremembé'] }), false);
assert.equal(cidadeSaiu(A, { estado: 'SP', cidades: ['Tremembé'] }), true);
assert.equal(cidadeSaiu(A, { estado: 'RJ', cidades: [] }), true);

const sel = ['Registro', 'REGISTRO'];
assert.equal(podarBairros(sel, grupos), sel);
assert.deepEqual(podarBairros(['Registro', 'Moema'], grupos), ['Registro']);

// Bairro digitado para monitorar continua visível como seleção, uma vez por nome.
assert.deepEqual(gruposForaDaLista(['Registro', 'Água Quente', 'AGUA QUENTE'], grupos, norm),
  [{ label: 'Água Quente', chave: 'agua quente', valores: ['Água Quente', 'AGUA QUENTE'], count: 0, custom: true }]);
console.log('bairros-filtro: ok');
