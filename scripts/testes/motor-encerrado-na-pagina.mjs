// ENCERRADO NA PÁGINA (26/10, #277): lote ATIVO que a releitura acha encerrado sai do acervo — mas só quando o banco
// não conhece praça futura. Linhas REAIS de 26/10 (imoveis_leilao).
import assert from 'node:assert/strict';
const { classificarEncerrados } = await import('../lib/motor/runner.mjs');
const agora = Date.parse('2026-10-26T15:44:08Z');

// GIORDANOLEILOES 219127: judicial sem data nenhuma, parado desde 23/09 — nunca expiraria pela limpeza por data.
// RAFAELLEILOEIRO 1014: 1º leilão 20/10, 2º 27/10 no banco, e a página "encerrado" (lote.status 2) → conflito, fica.
// Retido na janela de proposta (sem lance apurado há 3 dias) → fica, nem conflito.
// Praça de 20/10 já passada e página encerrada → sai.
const r = classificarEncerrados([
  { id: 'giordano_219127', data_leilao: null, data_leilao_2: null, data_fim: null, resultado_leilao: null },
  { id: 'rafael_1014', data_leilao: '2026-10-20T10:00:00-03:00', data_leilao_2: '2026-10-27 15:00:00+00', data_fim: '2026-10-27', resultado_leilao: null },
  { id: 'retido', data_leilao: '2026-10-20T10:00:00-03:00', resultado_leilao: 'sem_lance', resultado_apurado_em: '2026-10-23T12:00:00Z' },
  { id: 'vencido', data_leilao: '2026-10-20T10:00:00-03:00', data_leilao_2: null, data_fim: '2026-10-20', resultado_leilao: null },
], agora);
assert.deepEqual(r.ids, ['giordano_219127', 'vencido']);
assert.deepEqual(r.conflito, ['rafael_1014']);
// data_fim de HOJE ainda vale até o fim do dia
assert.deepEqual(classificarEncerrados([{ id: 'hoje', data_fim: '2026-10-26' }], agora).conflito, ['hoje']);
// SUSPENSO (14/12, SIMONLEILOES real): apurado sem_lance há 8 dias, a página diz suspenso → sai na hora, fora da
// janela de proposta. E suspenso com praça FUTURA no banco também sai (suspender antes do leilão é o caso comum).
const s = classificarEncerrados([
  { id: 'simon_13254', fonte_id: 'simonleiloes_13254', data_leilao: '2026-11-30', data_fim: '2026-11-30', resultado_leilao: 'sem_lance', resultado_apurado_em: '2026-12-06T10:00:00Z' },
  { id: 'futuro', fonte_id: 'simonleiloes_futuro', data_leilao: '2027-01-25', resultado_leilao: null },
  { id: 'retido_sem_lance', fonte_id: 'simonleiloes_x', data_leilao: '2026-11-30', resultado_leilao: 'sem_lance', resultado_apurado_em: '2026-12-06T10:00:00Z' },
], Date.parse('2026-12-14T16:00:00Z'), new Set(['simonleiloes_13254', 'simonleiloes_futuro']));
assert.deepEqual(s.suspensos, ['simon_13254', 'futuro']);
assert.deepEqual(s.ids, []);
assert.deepEqual(s.conflito, []);
// Sem o conjunto (fontes que não dizem suspenso), nada muda.
assert.deepEqual(r.suspensos, []);
console.log('✓ motor: encerrado na página sai do acervo; praça futura no banco é conflito e fica');
