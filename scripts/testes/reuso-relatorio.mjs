// 06/12 — reaproveitar relatório de outro usuário (api/_reuso-relatorio.js).
import assert from 'node:assert/strict';
import { impressaoMercado, mercadoServeDeReuso, documentalServeDeReuso, copiaParaReuso, REUSO_DIAS } from '../../api/_reuso-relatorio.js';

const agora = Date.parse('2026-12-06T12:00:00Z');
const d = { id: 'tsn_a', nome: 'Casa X', tipo: 'casa', valorArrematacao: 300000, cetAnual: 12, sinalPercentual: 5, riscos: [] };
const m = { endereco: 'Rua A', cidade: 'Itu', estado: 'SP', areaM2: 100, tipoImovel: 'casa' };
const base = { mercadoInputs: m, parecerInputs: { d, cenario: 'À Vista', cenarioEscolhido: false }, perfil: 'investidor' };

// Dois usuários que abrem o lote e clicam sem mexer: mesma impressão (o id local e o nome da tela não contam).
assert.equal(impressaoMercado(base), impressaoMercado({ ...base, parecerInputs: { ...base.parecerInputs, d: { ...d, id: 'tsn_b', nome: 'outro' } } }));
// Ordem das chaves não importa.
assert.equal(impressaoMercado(base), impressaoMercado({ ...base, mercadoInputs: { tipoImovel: 'casa', areaM2: 100, estado: 'SP', cidade: 'Itu', endereco: 'Rua A' } }));
// Mexeu no lance, no cenário, no financiamento ou o perfil é outro: NÃO reaproveita.
assert.notEqual(impressaoMercado(base), impressaoMercado({ ...base, parecerInputs: { ...base.parecerInputs, d: { ...d, valorArrematacao: 280000 } } }));
assert.notEqual(impressaoMercado(base), impressaoMercado({ ...base, parecerInputs: { ...base.parecerInputs, cenario: 'Alavancado' } }));
assert.notEqual(impressaoMercado(base), impressaoMercado({ ...base, parecerInputs: { ...base.parecerInputs, cenarioEscolhido: true } }));
assert.notEqual(impressaoMercado(base), impressaoMercado({ ...base, parecerInputs: { ...base.parecerInputs, d: { ...d, cetAnual: 9 } } }));
assert.notEqual(impressaoMercado(base), impressaoMercado({ ...base, perfil: 'moradia' }));
assert.notEqual(impressaoMercado(base), impressaoMercado({ ...base, mercadoInputs: { ...m, areaM2: 120 } }));

// Mercadológico: só completo, sem vício e recente.
const ok = { status: 'concluida', erro: null, regen_motivo: null, updated_at: '2026-12-05T10:00:00Z', result: { parecer: 'Parecer...', valorMercado: 500000 } };
assert.ok(mercadoServeDeReuso(ok, agora));
assert.ok(!mercadoServeDeReuso({ ...ok, result: { ...ok.result, mercadoVazio: true } }, agora));
assert.ok(!mercadoServeDeReuso({ ...ok, result: { ...ok.result, parecer: '  ' } }, agora));
assert.ok(!mercadoServeDeReuso({ ...ok, result: { ...ok.result, parecerPendente: true } }, agora));
assert.ok(!mercadoServeDeReuso({ ...ok, result: { ...ok.result, valorMercado: 0 } }, agora));
assert.ok(!mercadoServeDeReuso({ ...ok, regen_motivo: 'parecer_vazio' }, agora));
assert.ok(!mercadoServeDeReuso({ ...ok, erro: 'regeracao_falhou: x' }, agora));
assert.ok(!mercadoServeDeReuso({ ...ok, status: 'gerando' }, agora));
assert.ok(!mercadoServeDeReuso({ ...ok, updated_at: new Date(agora - (REUSO_DIAS + 1) * 864e5).toISOString() }, agora));

// Documental: laudo emitido, sem vício, e nenhum anexo novo depois dele.
const doc = { status: 'concluida', erro: null, regen_motivo: null, updated_at: '2026-12-05T10:00:00Z', result: { parecer: 'x'.repeat(300) } };
assert.ok(documentalServeDeReuso(doc, '2026-12-01T00:00:00Z', agora));
assert.ok(documentalServeDeReuso(doc, null, agora));
assert.ok(!documentalServeDeReuso(doc, '2026-12-05T11:00:00Z', agora));             // matrícula nova depois do laudo
assert.ok(!documentalServeDeReuso({ ...doc, result: { precisaDocumentos: true, parecer: 'x'.repeat(300) } }, null, agora));
assert.ok(!documentalServeDeReuso({ ...doc, regen_motivo: 'cnj_nao_consultado' }, null, agora));
assert.ok(!documentalServeDeReuso({ ...doc, result: { parecer: 'curto' } }, null, agora));

// Cópia: independente da original e marcada.
const orig = { parecer: 'p', mercado: { a: 1 } };
const c = copiaParaReuso(orig, '2026-12-05T10:00:00Z');
c.mercado.a = 2;
assert.equal(orig.mercado.a, 1);
assert.deepEqual(c.reaproveitadoDeOutro, { em: '2026-12-05T10:00:00Z' });
console.log('reuso-relatorio: ok');
