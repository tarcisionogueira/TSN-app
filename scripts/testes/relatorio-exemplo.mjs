// O relatório de exemplo é página de venda: a conta tem de fechar e o teto tem de respeitar o retorno que a tela promete.
import assert from 'node:assert/strict';
import { EXEMPLO, contaExemplo } from '../../src/lib/relatorio-exemplo.js';

const c = contaExemplo();
assert.equal(EXEMPLO.anuncios.length % 2, 1, 'mediana exige número ímpar de anúncios');
assert.equal(c.valorMercado, 420000);
assert.equal(Math.round(EXEMPLO.lanceMinimo + c.custos.reduce((s, [, v]) => s + v, 0)), Math.round(c.investido), 'soma da lista = total');
assert.equal(Math.round(c.vendaLiquida - c.investido - c.imposto), Math.round(c.lucro));
assert.ok(c.lanceMaximo > EXEMPLO.lanceMinimo);
const noTeto = contaExemplo({ ...EXEMPLO, lanceMinimo: c.lanceMaximo }).retorno;
const acima = contaExemplo({ ...EXEMPLO, lanceMinimo: c.lanceMaximo + 1000 }).retorno;
assert.ok(noTeto >= EXEMPLO.retornoMinimo * 100 && acima < EXEMPLO.retornoMinimo * 100, `teto: ${noTeto} / ${acima}`);
console.log('relatorio-exemplo: ok', c.valorMercado, Math.round(c.lucro), c.retorno.toFixed(1), c.lanceMaximo);
