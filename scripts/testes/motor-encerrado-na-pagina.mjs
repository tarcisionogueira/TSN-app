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
// janela de proposta. Com praça FUTURA (24/12, dono) não sai: fica no ar sinalizado.
const s = classificarEncerrados([
  { id: 'simon_13254', fonte_id: 'simonleiloes_13254', data_leilao: '2026-11-30', data_fim: '2026-11-30', resultado_leilao: 'sem_lance', resultado_apurado_em: '2026-12-06T10:00:00Z' },
  { id: 'futuro', fonte_id: 'simonleiloes_futuro', data_leilao: '2027-01-25', resultado_leilao: null },
  { id: 'retido_sem_lance', fonte_id: 'simonleiloes_x', data_leilao: '2026-11-30', resultado_leilao: 'sem_lance', resultado_apurado_em: '2026-12-06T10:00:00Z' },
], Date.parse('2026-12-14T16:00:00Z'), new Map([['simonleiloes_13254', 'suspenso'], ['simonleiloes_futuro', 'suspenso']]));
assert.deepEqual(s.suspensos, ['simon_13254']);
assert.deepEqual(s.sinalizar, [{ id: 'futuro', situacao: 'suspenso', nova: true }]);
assert.deepEqual(s.ids, []);
assert.deepEqual(s.conflito, []);
// RETIRADO (24/12, Rocha 43582): leilão em 28/12 → sinalizado; já marcado não regrava; sem data → sinalizado;
// com a data passada segue o caminho de encerrado.
const t = classificarEncerrados([
  { id: 'futuro', fonte_id: 'a', data_leilao: '2026-12-28T10:00:00-03:00' },
  { id: 'marcado', fonte_id: 'b', data_leilao: '2026-12-28T10:00:00-03:00', situacao_site: 'retirado' },
  { id: 'semdata', fonte_id: 'c' },
  { id: 'passado', fonte_id: 'd', data_leilao: '2026-12-01T10:00:00-03:00' },
], Date.parse('2026-12-24T12:00:00Z'), new Map(['a', 'b', 'c', 'd'].map((k) => [k, 'retirado'])));
assert.deepEqual(t.sinalizar.map((x) => [x.id, x.nova]), [['futuro', true], ['marcado', false], ['semdata', true]]);
assert.deepEqual([t.ids, t.conflito, t.suspensos], [['passado'], [], []]);
// A Rocha declara no CAMPO do lote; a palavra solta (chave `leilao_suspenso`) não conta.
const { situacaoDaRocha } = await import('../lib/rocha-parse.mjs');
const pag = (lote, leilao) => `<x :leilao="${JSON.stringify(leilao).replace(/"/g, '&quot;')}" :lote="${JSON.stringify(lote).replace(/"/g, '&quot;')}"></x>`;
assert.deepEqual(situacaoDaRocha(pag({ lote_status: 'retirado' }, { leilao_suspenso: 0 })), { retirado: true, suspenso: false });
assert.deepEqual(situacaoDaRocha(pag({ lote_status: 'aberto' }, { leilao_suspenso: 0 })), { retirado: false, suspenso: false });
assert.deepEqual(situacaoDaRocha(pag({ lote_status: 'aberto' }, { leilao_suspenso: 1 })), { retirado: false, suspenso: true });
// Sem o conjunto (fontes que não dizem suspenso), nada muda.
assert.deepEqual(r.suspensos, []);
console.log('✓ motor: encerrado na página sai do acervo; praça futura no banco é conflito e fica');
