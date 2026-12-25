// Relatório refeito sem nada novo e repetição automática (25/12). Dados fictícios.
import assert from 'node:assert/strict';
import { formularioMudou, mercadoSemMudanca, documentalSemMudanca, laudoTemNovidade, vazioTemChance, relatorioSemMudanca } from '../../api/_nada-mudou.js';
import { serveParaMercado, substituiArquivo, filaRapida, textoParaConferir, MODELO_ANEXO, MODELO_LEITURA } from '../../api/_apontamentos.js';

const agora = Date.parse('2026-12-25T12:00:00Z');
const ha = (h) => new Date(agora - h * 36e5).toISOString();
const d = { id: 'a', tipo: 'casa', cidade: 'Cidade Teste', areaM2: 90, valorArrematacao: 200000, valorMercado: 0, valorLocacao: 0, valorAvaliacao: 0, taxaLeiloeiroPercentual: 5, iptuMensal: 0, manutencaoEstimada: 0, somenteAVista: true, objetivoCompra: 'investimento' };
const result = { valorMercado: 400000, valorLocacao: 2000, valorAvaliacao: 380000, parecer: 'x', mercado: { condicoesEdital: { custos: { iptuAnual: 1200 } }, metodologia: { area: { valor: 90, terreno: 150 } } } };
const pi = (x = {}, y = {}) => ({ d: { ...d, ...x }, cenario: 'À Vista', cenarioEscolhido: null, ...y });
const mudou = (x, y, antes = pi()) => formularioMudou(antes, pi(x, y), result);

assert.equal(mudou({}), false);
// O que o próprio relatório preencheu na ficha não é pedido novo.
assert.equal(mudou({ id: 'b', valorMercado: 400000, valorLocacao: 2000, valorAvaliacao: 380000, areaTerrenoM2: 150, iptuMensal: 100, parecer: 'texto', prazoReformaMeses: 6 }), false);
// Ficha reaberta vazia depois de um relatório mais antigo.
assert.equal(formularioMudou(pi({ valorMercado: 390000 }), pi(), result), false);
// O que a pessoa muda conta sempre, mesmo que o número apareça no relatório.
for (const x of [{ valorArrematacao: 210000 }, { valorArrematacao: 380000 }, { objetivoCompra: 'moradia' }, { manutencaoEstimada: 30000 }, { areaM2: 95 }, { valorMercado: 450000 }, { nomeCondominio: 'Teste' }, { iptuMensal: 333 }]) assert.equal(mudou(x), true, JSON.stringify(x));
assert.equal(mudou({}, { cenario: 'Alavancado' }), false); // quem escolheu foi a tela
assert.equal(mudou({}, { cenario: 'Alavancado', cenarioEscolhido: true }), true);

const linha = (x = {}) => ({ status: 'concluida', erro: null, regen_motivo: null, updated_at: ha(2), inputs: { parecerInputs: pi(), perfil: 'moderado' }, result, ...x });
const pedido = { parecerInputs: pi(), perfil: 'moderado', agora };
assert.equal(mercadoSemMudanca(linha(), pedido), true);
assert.equal(mercadoSemMudanca(linha({ updated_at: ha(24 * 8) }), pedido), false);
assert.equal(mercadoSemMudanca(linha(), { ...pedido, ultimoAnexoEm: ha(1) }), false);
assert.equal(mercadoSemMudanca(linha(), { ...pedido, ultimoAnexoEm: ha(5) }), true);
assert.equal(mercadoSemMudanca(linha(), { ...pedido, perfil: 'arrojado' }), false);
assert.equal(mercadoSemMudanca(linha(), { ...pedido, docsManuais: [{ tipo: 'edital', texto: 'x' }] }), false);
assert.equal(mercadoSemMudanca(linha({ result: { ...result, mercado: { ...result.mercado, buscaFraca: true } } }), pedido), false);
assert.equal(mercadoSemMudanca(linha({ result: { ...result, parecerPendente: true } }), pedido), false);
assert.equal(mercadoSemMudanca(linha({ correcoes_sugeridas: { correcoes: [{}] } }), pedido), false);
assert.equal(mercadoSemMudanca(null, pedido), false);

const doc = (r = {}) => ({ status: 'concluida', updated_at: ha(2), result: { parecer: 'p'.repeat(300), processo: '0000000-00.0000.0.00.0001', ...r } });
assert.equal(documentalSemMudanca(doc(), { agora }), true);
assert.equal(documentalSemMudanca(doc(), { agora, body: { processoNumero: '00000000000000000001' } }), true);
assert.equal(documentalSemMudanca(doc(), { agora, body: { processoNumero: '00000000000000000009' } }), false);
assert.equal(documentalSemMudanca(doc(), { agora, body: { textoEdital: 'novo' } }), false);
assert.equal(documentalSemMudanca(doc({ documentosNaoLidos: [{ rotulo: 'edital' }] }), { agora }), false);
assert.equal(documentalSemMudanca(doc({ preliminar: true }), { agora }), false);
assert.equal(documentalSemMudanca(doc(), { agora, ultimoAnexoEm: ha(1) }), false);

// Banco fora: gera como antes, nunca devolve "nada mudou".
assert.equal(await relatorioSemMudanca(async () => ({ ok: false, status: 500 }), { tabela: 'analises_documental', ownerId: 'u', imovelId: 'x', body: {} }), null);

const laudo = { user_id: 'u', imovel_id: 'i', updated_at: ha(5) };
assert.equal(laudoTemNovidade(laudo, [{ user_id: 'u', imovel_id: 'i', updated_at: ha(6) }]), false);
assert.equal(laudoTemNovidade(laudo, [{ user_id: 'u', imovel_id: 'i', updated_at: ha(4) }]), true);
assert.equal(laudoTemNovidade(laudo, [{ user_id: 'outro', imovel_id: 'i', updated_at: ha(4) }]), false);
const vz = { updated_at: ha(5), inputs: { mercadoInputs: { areaM2: 0, areaTerrenoM2: 0 } } };
assert.equal(vazioTemChance(vz), false);
assert.equal(vazioTemChance(vz, { areaLote: 80 }), true);
assert.equal(vazioTemChance(vz, { ultimoAnexoEm: ha(1) }), true);
assert.equal(vazioTemChance(vz, { ultimoAnexoEm: ha(9) }), false);
assert.equal(vazioTemChance({ ...vz, inputs: { mercadoInputs: { areaM2: 70 } } }), true);

// Leitura rápida: quando serve ao mercado e quando pode ficar no lugar do arquivo.
const cond = (n) => Array(n).fill({ tema: 't', texto: 'x' });
assert.equal(serveParaMercado({ tipoDocumento: 'edital', condicoes: cond(9) }, 'legibilidade parcial'), true);
assert.equal(serveParaMercado({ tipoDocumento: 'edital', condicoes: cond(2) }, 'legibilidade parcial'), false);
assert.equal(serveParaMercado({ tipoDocumento: 'matricula', condicoes: cond(9) }, 'legibilidade parcial'), false);
assert.equal(serveParaMercado({ tipoDocumento: 'edital', condicoes: cond(9) }, 'resposta interrompida (max_tokens)'), false);
assert.equal(serveParaMercado(null, 'sem leitura'), false);
assert.equal(substituiArquivo({ modelo: MODELO_ANEXO, leitura: { tipoDocumento: 'matricula' } }), false);
assert.equal(substituiArquivo({ modelo: MODELO_LEITURA, leitura: { tipoDocumento: 'matricula' } }), true);
assert.equal(substituiArquivo({ modelo: MODELO_ANEXO, leitura: { tipoDocumento: 'laudo' } }), true);
assert.equal(filaRapida(1)[0], MODELO_ANEXO);
assert.match(textoParaConferir([{ tipoDocumento: 'edital', apontamentos: [{ ponto: 'ocupado', gravidade: 'alta' }] }]), /não são fonte[\s\S]*ocupado/);
assert.equal(textoParaConferir([]), '');
console.log('nada-mudou: ok');
