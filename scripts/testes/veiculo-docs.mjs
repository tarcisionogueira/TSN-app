import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VEICULO_DOC_TIPOS, documentosFaltando, tiposSugeridos, mimeDoVeiculoDoc, anexadoEm } from '../../src/utils/veiculoDocs.js';
import { emailDocumentoVeiculo } from '../../api/_veiculo-anexo-email.js';

// Banco e tela com a MESMA lista de tipos e rótulos.
const sql = readFileSync(new URL('../../supabase/migrations/20261224d_veiculo_caso_anexos.sql', import.meta.url), 'utf8');
const doCheck = [...sql.match(/check \(tipo in \(([\s\S]*?)\)\)/)[1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
assert.deepEqual(doCheck.sort(), VEICULO_DOC_TIPOS.map(([k]) => k).sort());
for (const [k, l] of VEICULO_DOC_TIPOS) if (k !== 'outro') assert.ok(sql.includes(`when '${k}' then '${l}'`), `rótulo divergente: ${k}`);

// Exigência por etapa: vale a partir da etapa e segue até anexar; cancelado não exige.
assert.deepEqual(documentosFaltando('arrematado', []), []);
assert.deepEqual(documentosFaltando('pagamento_confirmado', []), ['comprovante_pagamento_lance']);
assert.deepEqual(documentosFaltando('retirada_liberada', [{ tipo: 'comprovante_pagamento_lance' }]), ['autorizacao_retirada']);
assert.deepEqual(documentosFaltando('concluido', [{ tipo: 'comprovante_pagamento_lance' }, { tipo: 'autorizacao_retirada' }]), ['documento_final']);
assert.deepEqual(documentosFaltando('cancelado', []), []);

assert.equal(tiposSugeridos('documentos_retirada')[0], 'termo_responsabilidade');
assert.equal(tiposSugeridos('documentado')[0], 'documento_final');
assert.equal(mimeDoVeiculoDoc('IMG_1.HEIC'), 'image/heic');
assert.equal(mimeDoVeiculoDoc('x.html'), null);
assert.equal(anexadoEm('2026-12-24T17:05:00Z'), 'Anexado em 24/12/2026 às 14:05');

const m = emailDocumentoVeiculo({ nome: '<b>Ana</b> Souza', veiculo: 'Tracker <script>' });
assert.ok(m.html.includes('<a href="https://bidprobrasil.com.br" style="text-decoration:none;"><div'), 'logo clicável');
assert.ok(m.html.includes('mensagem automática, não responda') && m.texto.includes('mensagem automática, não responda'));
assert.ok(!m.html.includes('<script>') && !m.html.includes('<b>Ana'));
console.log('veiculo-docs: ok');
