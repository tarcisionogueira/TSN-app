// 23/12 (Franco): o status do LEILÃO ("Arrematado" quando um lote do evento vendeu) fazia todo lote sair vendido.
// Campos reais do GetRealTime da francoleiloes.com.br, lotes 9884, 10361, 10172 e 10176.
import assert from 'node:assert/strict';
import { achadoDoRealTimeLeilaoEletronico as a } from '../../api/_resultado-leilaoeletronico.js';

const base = { StatusLeilao: 'Arrematado', ID_Leiloes_Lance_Vencedor: 0, Vencedor: { Valor: 0 }, ValorLanceAtual: 0, ID_Leiloes_Proposta: 0, ID_Leiloes_Lance_PropostaAtual: 0 };

assert.deepEqual(a({ ...base, StatusLote: 'Arrematado', Lote_SubStatus: 'Arrematado', ID_Leiloes_Lance_Vencedor: 8141, Vencedor: { Valor: 316489.19 }, ValorLanceAtual: 316489.19 }),
  { resultado: 'vendido', valor: 316489.19 }, 'lote arrematado continua vendido');
assert.deepEqual(a({ ...base, StatusLote: 'Encerrado', Lote_SubStatus: 'Encerrado' }),
  { resultado: 'sem_lance', valor: null }, 'lote encerrado sem lance, num leilão "Arrematado"');
assert.deepEqual(a({ ...base, StatusLote: 'Suspenso', Lote_SubStatus: 'Suspenso' }),
  { resultado: 'cancelado', valor: null }, 'lote suspenso sem vencedor');
assert.deepEqual(a({ ...base, StatusLote: 'Suspenso', Lote_SubStatus: 'Suspenso', ID_Leiloes_Lance_Vencedor: 8157, Vencedor: { Valor: 490000 } }),
  { resultado: 'vendido', valor: 490000 }, 'suspenso COM vencedor fica vendido');
assert.deepEqual(a({ StatusLeilao: 'Encerrado', ValorLanceAtual: 0 }), { resultado: 'sem_lance', valor: null }, 'sem status do lote, vale o do leilão');

console.log('ok — tempo real decide pelo status do lote');
