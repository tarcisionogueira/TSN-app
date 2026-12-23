// Leitura única dos documentos (23/12): só leitura COMPLETA substitui o PDF no jurídico. Dados fictícios.
import assert from 'node:assert/strict';
import { motivoIncompleta, impressaoDoc, pistasProcessuais, textoDaLeitura, textoParaViabilidade } from '../../api/_apontamentos.js';
import { candidatos } from '../../api/ler-documentos.js';

const ato = (a, x = {}) => ({ ato: a, data: '2020-01-01', evento: 'penhora', partes: '', valor: '', situacao: 'ativo', trecho: 'x', ...x });
const mat = (atos, x = {}) => ({ tipoDocumento: 'matricula', legibilidade: 'total', identificacao: [], pessoas: [], condicoes: [], apontamentos: [], devedor: { nome: '', documento: '' }, atos, ...x });
assert.equal(motivoIncompleta(mat([ato('R-1'), ato('Av-2'), ato('R-3')])), null);
assert.match(motivoIncompleta(mat([ato('R-1'), ato('R-3')])), /pulados.*2/);
assert.match(motivoIncompleta(mat([ato('R-1')], { legibilidade: 'parcial' })), /parcial/);
assert.match(motivoIncompleta(mat([ato('R-1')]), { parou: 'max_tokens' }), /interrompida/);
assert.match(motivoIncompleta(mat([])), /sem atos/);
assert.equal(motivoIncompleta(null), 'sem leitura');
assert.match(motivoIncompleta({ tipoDocumento: 'edital', legibilidade: 'total', condicoes: [] }), /condição/);

assert.equal(impressaoDoc({ kind: 'pdf', base64: 'QQ==' }), impressaoDoc({ kind: 'pdf', base64: 'QQ==' }));
assert.notEqual(impressaoDoc({ kind: 'pdf', base64: 'QQ==' }), impressaoDoc({ kind: 'pdf', base64: 'Qg==' }));
assert.notEqual(impressaoDoc({ kind: 'imagem', base64: 'QQ==' }), impressaoDoc({ kind: 'pdf', base64: 'QQ==' }));

// Processo citado na MATRÍCULA não vira o processo do leilão; o do edital sim.
const num = '00000000000000000000';
const m = mat([ato('R-1')], { identificacao: [{ campo: 'numeroProcesso', valor: num }], devedor: { nome: 'Fulano de Teste', documento: '11111111111' } });
assert.equal(pistasProcessuais([m]).processo, null);
assert.equal(pistasProcessuais([m, { ...m, tipoDocumento: 'edital', devedor: {} }]).processo, num);
assert.equal(pistasProcessuais([m]).nome, 'Fulano de Teste');
assert.equal(pistasProcessuais([]).nome, null);

const t = textoDaLeitura(m, 'Matrícula');
assert.match(t, /LEITURA INTEGRAL/); assert.match(t, /R-1/);
const v = textoParaViabilidade([{ ...m, condicoes: [{ tema: 'comissão', texto: '5%' }], apontamentos: [{ ponto: 'penhora antiga', gravidade: 'alta', afeta: 'juridico' }, { ponto: 'copropriedade de dois ex-cônjuges', gravidade: 'alta', afeta: 'juridico' }, { ponto: 'IPTU', gravidade: 'media', afeta: 'custo' }] }]);
assert.match(v, /comissão/); assert.match(v, /IPTU/); assert.match(v, /jurídico.*penhora antiga/); assert.match(v, /atenção \(alta\): copropriedade/); assert.doesNotMatch(v, /Fulano/);
assert.equal(textoParaViabilidade([]), '');

const c = candidatos({ link_matricula: 'https://x.test/m.pdf', link_edital: 'https://x.test/e.pdf', anexos: [{ url: 'https://x.test/foto.jpg', nome: 'fachada' }, { url: 'https://x.test/l.pdf', nome: 'Laudo' }, { url: 'https://x.test/m.pdf', nome: 'Matrícula' }] },
  [{ tipo: 'guia_parcela', nome: 'guia', storage_path: 'g.pdf' }, { tipo: 'edital', nome: 'Edital', storage_path: 'e.pdf' }]);
assert.deepEqual(c.map((x) => x.rotulo), ['Matrícula', 'Edital', 'Edital', 'Laudo']);
console.log('leitura-unica: ok');
