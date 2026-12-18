// Análise técnica (17/12): extração por regex, nível, custo, prazo, avisos e pré-preenchimento da viabilidade.
// Os trechos dos laudos são dos documentos reais usados na calibragem (Porto Velho e Itanhaém), sem nomes de pessoas.
import assert from 'node:assert/strict';
import { extrairTecnicoTexto, normalizarTecnicoIA } from '../../api/_doc-extracao.js';
import { montarAnaliseTecnica, linhasAnaliseTecnica, preencherPrazoReforma, tetoDeReforma, explicacaoTeto, nivelDoTexto, classePadrao, analiseTecnicaDoLote, AVISO_FOTO_ANTIGA } from '../../src/lib/analise-tecnica.js';
import { linhasTecnicasDossie, tetoReformaDossie, calcularOperacao } from '../../src/utils/dossie.js';
import { calcularMetricasCenario } from '../../src/utils/calculos.js';

const hoje = new Date('2026-12-17T12:00:00Z');
const enche = ' Documento de avaliação do imóvel para fins de garantia, conforme as normas técnicas aplicáveis ao caso.';
const linha = (a, k) => linhasAnaliseTecnica(a).find(([x]) => x === k)[1];

// ── Extração ────────────────────────────────────────────────────────────────────────────────
const itanhaem = extrairTecnicoTexto(`${enche} nos deu acesso parcial ao IA. Portanto no dia 15/03/2024, às 14:00 horas começamos a vistoria, permanecendo no local. Verificamos que o imóvel é padrão NORMAL em todos os aspectos. O prédio tem idade aparente de 25 (vinte e cinco) anos de construção, e seu estado de conservação, aspecto e aparência são de REPAROS SIMPLES (E), onde foi identificado: paredes sujas, descascando a pintura, madeiras ressecadas. Itanhaém, 13 de Fevereiro de 2025.`, 'laudo');
assert.equal(itanhaem.idadeAnos, 25); assert.equal(itanhaem.dataVistoria, '2024-03-15'); assert.equal(itanhaem.dataAvaliacao, '2025-02-13');
assert.equal(itanhaem.vistoria, 'parcial'); assert.equal(itanhaem.padrao, 'normal'); assert.match(itanhaem.conservacao, /^REPAROS SIMPLES/);

const pvh = extrairTecnicoTexto(`${enche} Padrão de Acabamento: NORMAL sim. Idade aparente: 15,00 Estado de Conservação: ENTRE REGULAR E REP. SIMPLES 1 275,70 Valor Mínimo Admissível: R$ 887.336,75 Porto Velho 24 abril 2024 Foto 01: Vista externa Vista interna das unidades`, 'laudo');
assert.equal(pvh.idadeAnos, 15); assert.equal(pvh.dataAvaliacao, '2024-04-24'); assert.equal(pvh.vistoria, 'interna');
assert.match(pvh.conservacao, /^ENTRE REGULAR E reparos SIMPLES$/i);

const mat = extrairTecnicoTexto(`${enche} AV-07-42.512. Em 03 de novembro de 2022. Edificação. Certifico que, instruído com a Carta de Habite-se, fica constando no imóvel uma edificação.`, 'matricula');
assert.deepEqual(mat, { anoAverbacao: 2022 }, 'averbação não é ano de construção');
// Edital: cláusula genérica não vira estado de conservação; valor atualizado não vira data de avaliação.
const ed = extrairTecnicoTexto(`${enche} O imóvel será vendido no estado de conservação em que se encontra, em bom ou mau estado. Avaliado em R$ 500.000,00, em outubro de 2023.`, 'edital');
assert.equal(ed.conservacao, undefined); assert.equal(ed.dataAvaliacao, '2023-10');
assert.equal(extrairTecnicoTexto(`${enche} Avaliação R$ 500.000,00 atualizada para outubro de 2026.`, 'edital'), null);
// Tabela de critério e negação não são indício.
assert.equal(extrairTecnicoTexto(`${enche} Tabela de Ross-Heidecke: estado H, edificação com trincas e infiltrações generalizadas.`, 'laudo'), null);
assert.equal(extrairTecnicoTexto(`${enche} O imóvel não apresenta infiltrações nem trincas.`, 'laudo'), null);
assert.equal(extrairTecnicoTexto(`${enche} Há infiltração no teto do quarto dos fundos.`, 'laudo').problemas.length, 1);
// IA: zero, vazio e valor fora da régua não viram dado.
assert.equal(normalizarTecnicoIA({ anoConstrucao: 0, idadeAnos: 0, dataAvaliacao: '', vistoria: 'talvez', problemas: [], temFotos: false }), null);
assert.deepEqual(normalizarTecnicoIA({ anoConstrucao: 1998, dataVistoria: '2025-13-40', vistoria: 'Externa' }), { anoConstrucao: 1998, vistoria: 'externa' });

// ── Nível ───────────────────────────────────────────────────────────────────────────────────
assert.equal(nivelDoTexto('Bom estado, sem infiltrações ou trincas aparentes'), 1);
assert.equal(nivelDoTexto('ENTRE REGULAR E reparos SIMPLES'), 2);
assert.equal(nivelDoTexto('necessita de reparos importantes'), 3);
assert.equal(nivelDoTexto('obra inacabada'), 3); assert.equal(nivelDoTexto('imóvel urbano'), null);
for (const [p, c] of [['medio_alto', 'medio_alto'], ['médio-alto', 'medio_alto'], ['alto_luxo', 'alto'], ['luxo', 'alto'], ['NORMAL', 'medio'], ['Econômico', 'popular'], ['', null]]) assert.equal(classePadrao(p), c, p);

const base = { tipo: 'casa', areaM2: 100, areaConfirmada: true, padrao: 'medio', fotosCapturaEm: '2026-12-01', hoje };
const m = (tecnico, extra = {}) => montarAnaliseTecnica({ ...base, tecnico, ...extra });
// Sem acesso ao interior: a idade decide, e o texto avisa.
assert.equal(m({ laudo: { anoConstrucao: 2024 } }).nivel, 1);
assert.equal(m({ laudo: { anoConstrucao: 2010 } }).nivel, 2);
assert.equal(m({ laudo: { anoConstrucao: 1980 } }).nivel, 3);
const vazio = m({});
assert.equal(vazio.nivel, 2); assert.ok(vazio.nivelAssumido && /mais pesado/.test(vazio.avisos[0]));
assert.equal(m({ matricula: { anoAverbacao: 2025 } }).nivel, 2, 'averbação recente não prova imóvel novo');
// Vistoria interna com bom estado vale mais que a idade.
assert.equal(m({ laudo: { anoConstrucao: 1980, vistoria: 'interna', conservacao: 'bom' } }).nivel, 1);
const inf = m({ laudo: { anoConstrucao: 2023, vistoria: 'interna', conservacao: 'bom', problemas: ['infiltração no teto'] } });
assert.equal(inf.nivel, 3); assert.ok(inf.profissional.chamar);
assert.equal(m({ laudo: { vistoria: 'interna', conservacao: 'bom' } }).profissional.chamar, false);

// ── Teto de reforma: o máximo que mantém o piso, na MESMA conta de margem do relatório ─────────
const d = { valorArrematacao: 300000, valorMercado: 700000, taxaLeiloeiroPercentual: 5, itbiPercentual: 3, prazoVendaMeses: 12, iptuMensal: 100, sinalPercentual: 25, prazoMeses: 30, cetAnual: 12 };
for (const aVista of [true, false]) {
  const t = tetoDeReforma(d, aVista), roi = (r) => calcularMetricasCenario({ ...d, manutencaoEstimada: r }, 300000, aVista).roi;
  assert.ok(t.cabe && t.valor > 0);
  assert.ok(roi(t.valor) >= 30, 'no teto ainda há 30%'); assert.ok(roi(t.valor + 200) < 30, 'acima do teto, não');
  assert.ok(tetoDeReforma({ ...d, valorArrematacao: 330000 }, aVista).valor < t.valor, 'lance maior, teto menor');
  assert.equal(tetoDeReforma({ ...d, manutencaoEstimada: 50000 }, aVista).valor, t.valor, 'o teto não depende da reforma digitada');
}
const t = tetoDeReforma(d, true);
assert.match(explicacaoTeto(t), /ainda não tem reforma/);
assert.match(explicacaoTeto(tetoDeReforma({ ...d, manutencaoEstimada: t.valor + 1000 }, true)), /passa do teto/);
assert.match(explicacaoTeto(tetoDeReforma({ ...d, manutencaoEstimada: 1000 }, true)), /ainda cabem/);
const semFolga = tetoDeReforma({ ...d, valorMercado: 400000 }, true);
assert.equal(semFolga.valor, 0); assert.equal(semFolga.cabe, false); assert.match(linhasAnaliseTecnica(vazio, semFolga).find(([k]) => k === 'Teto de reforma')[1], /não cabe reforma/);
assert.ok(tetoDeReforma({ ...d, objetivoCompra: 'uso_proprio' }, true).valor > t.valor, 'uso próprio: piso é não perder a economia');
for (const falta of [{ valorMercado: 0 }, { valorArrematacao: 0 }]) assert.equal(tetoDeReforma({ ...d, ...falta }, true), null);
assert.match(linha(vazio, 'Teto de reforma'), /^não informado/);

// ── Prazo e o que NÃO se informa ────────────────────────────────────────────────────────────
assert.equal(vazio.prazoMeses, 3); assert.equal(m({}, { areaM2: 250 }).prazoMeses, 4);
const semArea = m({}, { areaM2: 0 });
assert.equal(semArea.prazoMeses, null); assert.equal(linha(semArea, 'Metragem construída'), 'não informado');
for (const k of ['Idade', 'Ano de construção', 'Data da avaliação', 'Data da vistoria', 'Tipo de vistoria', 'Estado de conservação']) assert.equal(linha(semArea, k), 'não informado');
assert.equal(m({}, { tipo: 'terreno' }), null); assert.equal(m({}, { tipo: 'comercial' }).prazoMeses, null);
const susp = m({}, { areaM2: 450, areaTerrenoM2: 450, areaConfirmada: false });
assert.equal(susp.prazoMeses, null); assert.doesNotMatch(linhasAnaliseTecnica(susp, t).find(([k]) => k === 'Teto de reforma')[1], /por m²/, 'área do terreno não é construída');

// ── Datas e avisos ──────────────────────────────────────────────────────────────────────────
assert.ok(m({ laudo: { dataAvaliacao: '2025-12-16' } }).avisos.includes(AVISO_FOTO_ANTIGA));
assert.ok(!m({ laudo: { dataAvaliacao: '2026-01-10' } }).avisos.includes(AVISO_FOTO_ANTIGA));
assert.ok(m({}, { fotosCapturaEm: '2025-06-01' }).avisos.includes(AVISO_FOTO_ANTIGA));
assert.equal(linha(m({}, { temFoto: false }), 'Data das fotos'), 'não informado');
assert.ok(m({}, { laudo: { existe: true, lido: false } }).avisos.some((x) => /não conseguiu ler/.test(x)));

// ── Prazo no formulário: o digitado pelo cliente vence, e nenhum valor de reforma entra sozinho ─
assert.deepEqual(preencherPrazoReforma({ manutencaoEstimada: 0, prazoReformaMeses: 3 }, vazio), { prazoReformaMeses: 3, origemPrazoReforma: 'bidpro' });
assert.equal(preencherPrazoReforma({ prazoReformaMeses: 5, origemPrazoReforma: 'cliente' }, vazio), null);
assert.equal(preencherPrazoReforma({ prazoReformaMeses: 7 }, vazio), null, 'valor anterior sem origem marcada fica');
assert.equal(preencherPrazoReforma({ prazoReformaMeses: 3 }, semArea), null);

// ── Ficha e Dossiê ──────────────────────────────────────────────────────────────────────────
const lote = analiseTecnicaDoLote({ tipo: 'apartamento', area_m2: 60, criado_em: '2026-11-01', link_foto: 'x', doc_fatos: {} }, hoje);
assert.ok(lote.avisos.some((x) => /metragem é a do anúncio/.test(x)));
const conta = { venda: 400000, lance: 151700, comissao_pct: 5, itbi_pct: 2, corretagem_pct: 5, imposto_pct: 15 };
const tD = tetoReformaDossie(conta, 30);
assert.ok(calcularOperacao({ ...conta, reforma: tD }).margem >= 30 && calcularOperacao({ ...conta, reforma: tD + 200 }).margem < 30);
assert.equal(tetoReformaDossie({ ...conta, venda: null }, 30), null); assert.equal(tetoReformaDossie({ ...conta, venda: 160000 }, 30), 0);
assert.equal(linhasTecnicasDossie(lote, tD).length, 9); assert.ok(linhasTecnicasDossie(lote).every(([, v]) => v));
assert.deepEqual(linhasTecnicasDossie(null), []);

// Ano de construção (18/12): explícito, estimado pela idade aparente ou limite pela averbação; sem nada, "não informado".
const anoC = (tecnico) => linha(m(tecnico), 'Ano de construção');
assert.equal(anoC({ matricula: { anoConstrucao: 1998 } }), '1998 (matrícula)');
assert.match(anoC({ laudo: { idadeAnos: 40, dataVistoria: '2026-04-02' } }), /^por volta de 1986, estimado pela idade aparente/);
assert.match(anoC({ matricula: { anoAverbacao: 2005 } }), /^2005 ou antes, ano da averbação/);
assert.equal(anoC({}), 'não informado');
console.log('ok — análise técnica');
