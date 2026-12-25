// REFAZER SEM NADA NOVO (25/12, dono: baratear os relatórios sem perder qualidade). Refazer o próprio relatório com o mesmo
// formulário e os mesmos documentos gastava a IA inteira para dizer a mesma coisa. Agora o servidor devolve o relatório
// pronto e a tela oferece "Refazer mesmo assim" (`refazer: true`).
// Na DÚVIDA, refaz: qualquer diferença que não seja comprovadamente do próprio sistema conta como mudança. A tela preenche o
// formulário com o que o relatório trouxe (valor de mercado, taxas e parcelas do edital, metragem); isso não é mudança.
// Teste: scripts/testes/nada-mudou.mjs.
import { mercadoServeDeReuso, documentalServeDeReuso } from './_reuso-relatorio.js';
import { aplicarCondicoesEdital } from '../src/lib/condicoes-pagamento.js';

const DIA_MS = 864e5;
export const NADA_MUDOU_DIAS = 7; // a mesma janela da pesquisa de mercado reaproveitada

// Identidade local da tela, texto livre e carimbos de origem: não mudam o relatório.
const IGNORA = new Set(['id', 'nome', 'observacoes', 'lancamentos', 'imovelIdAcervo', 'status', 'parecer', 'leiloeiro', 'riscos', 'condicoesFaltando',
  'parcelaMinimaEdital', 'prazoReformaMeses', 'origemPrazoReforma', 'origemCondicoesPagamento']);
// Só a pessoa muda estes: diferença é sempre mudança.
const DECISAO = new Set(['valorArrematacao', 'objetivoCompra', 'manutencaoEstimada', 'prazoVendaMeses', 'descontoAVistaPercentual', 'honorariosPercentual']);

const vazio = (v) => v === undefined || v === null || v === '' || v === 0 || v === false || (Array.isArray(v) && !v.length);
const igual = (a, b) => (vazio(a) && vazio(b)) || JSON.stringify(a) === JSON.stringify(b)
  || (!vazio(a) && !vazio(b) && typeof a !== 'object' && typeof b !== 'object' && String(a).trim() === String(b).trim());

function numeros(v, out = new Set(), nivel = 0) {
  if (typeof v === 'number' && v > 0) out.add(v);
  else if (v && typeof v === 'object' && nivel < 6) for (const x of Object.values(v)) numeros(x, out, nivel + 1);
  return out;
}

/** O formulário de agora pede um relatório diferente do que já existe? */
export function formularioMudou(antes, agora, result) {
  const a = antes?.d || {}, b = agora?.d || {};
  if (agora?.cenarioEscolhido && (!antes?.cenarioEscolhido || antes?.cenario !== agora?.cenario)) return true;
  if (antes?.cenarioEscolhido && !agora?.cenarioEscolhido) return true;
  const ce = result?.mercado?.condicoesEdital || {}, cst = ce.custos || {};
  const usados = numeros([result?.valorMercado, result?.valorLocacao, result?.valorAvaliacao, ce, result?.mercado?.metodologia?.area].map((x) => x || 0));
  if (Number(cst.iptuAnual) > 0) usados.add(Math.round(Number(cst.iptuAnual) / 12));
  const debitos = (Number(cst.iptuDebito) || 0) + (Number(cst.condominioDebito) || 0);
  const lance = Number(a.valorArrematacao) || 0;
  if (debitos > 0) { usados.add(debitos); if (debitos > lance) usados.add(debitos - lance); }
  // O que a tela aplica sozinha a partir do edital: a MESMA função que ela usa.
  const doEdital = aplicarCondicoesEdital(a, ce.regrasPagamento, ce.formaPagamento, { regrasOrigem: ce.regrasOrigem || '' }) || {};
  const doSistema = (k, v) => usados.has(Number(v)) || (k in doEdital && igual(doEdital[k], v));
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (IGNORA.has(k) || igual(a[k], b[k])) continue;
    if (DECISAO.has(k)) return true;
    if (vazio(b[k]) && (k === 'valorMercado' || k === 'valorLocacao')) continue; // quem calcula é o relatório; vazio não é pedido novo
    // Preenchido pelo relatório, ou a ficha reaberta sem o que o relatório tinha preenchido.
    if (doSistema(k, b[k]) || (vazio(b[k]) && doSistema(k, a[k]))) continue;
    return true;
  }
  return false;
}

const emDia = (row, agora) => agora - Date.parse(row?.updated_at || 0) <= NADA_MUDOU_DIAS * DIA_MS;
const anexoNovo = (ultimoAnexoEm, row) => Date.parse(ultimoAnexoEm || 0) >= Date.parse(row.updated_at);

export function mercadoSemMudanca(row, { parecerInputs, docsManuais = [], perfil, ultimoAnexoEm = null, agora = Date.now() }) {
  if (!mercadoServeDeReuso(row, agora) || !emDia(row, agora) || anexoNovo(ultimoAnexoEm, row)) return false;
  if (row.result.mercado?.buscaFraca || row.correcoes_sugeridas?.correcoes?.length) return false; // refazer pode melhorar
  if (!row.inputs?.parecerInputs?.d || !parecerInputs?.d) return false;
  if ('perfil' in row.inputs && (row.inputs.perfil || null) !== (perfil || null)) return false;
  if (!igual(row.inputs.docsManuais || [], docsManuais)) return false;
  return !formularioMudou(row.inputs.parecerInputs, parecerInputs, row.result);
}

export function documentalSemMudanca(row, { body = {}, ultimoAnexoEm = null, agora = Date.now() }) {
  if (!documentalServeDeReuso(row, ultimoAnexoEm, agora) || !emDia(row, agora)) return false;
  const r = row.result;
  if (r.preliminar || (r.documentosNaoLidos || []).some((d) => !d?.inexistente && !d?.porLimite)) return false; // refazer pode completar
  if (body.textoEdital || body.textoMatricula || body.inputs?.docsManuais?.length) return false;
  const texto = JSON.stringify(r);
  const num = String(body.processoNumero || '').replace(/\D/g, '');
  if (num && !texto.replace(/[.\-/\s]/g, '').includes(num)) return false;
  return !(body.processoNome && !texto.includes(body.processoNome));
}

/** Lê a linha e decide. Falha de leitura = null (gera, como antes): nunca bloqueia. */
export async function relatorioSemMudanca(sb, { tabela, ownerId, imovelId, ...pedido }) {
  try {
    const id = encodeURIComponent(String(imovelId));
    const mercado = tabela === 'analises_mercado';
    const uuid = /^[0-9a-f-]{36}$/i.test(String(imovelId));
    const lidas = await Promise.all([
      sb(`${tabela}?user_id=eq.${ownerId}&imovel_id=eq.${id}&select=inputs,result,updated_at,status,erro,regen_motivo${mercado ? ',correcoes_sugeridas' : ''}&limit=1`),
      uuid ? sb(`imovel_anexos?imovel_id=eq.${id}&select=criado_em&order=criado_em.desc&limit=1`) : null,
      mercado ? sb(`perfis?id=eq.${ownerId}&select=perfil_investidor&limit=1`) : null,
    ]);
    const ruim = lidas.find((r) => r && !r.ok);
    if (ruim) throw new Error(`HTTP ${ruim.status}`);
    const [[row], anexos, perfis] = await Promise.all(lidas.map((r) => (r ? r.json() : [])));
    if (!row) return null;
    const dados = { ...pedido, ultimoAnexoEm: anexos[0]?.criado_em || null, perfil: perfis[0]?.perfil_investidor || null };
    return (mercado ? mercadoSemMudanca(row, dados) : documentalSemMudanca(row, dados)) ? { result: row.result, em: row.updated_at } : null;
  } catch (e) { console.warn('[nada-mudou] não conferido (gera com IA):', e?.message || e); return null; }
}

/** LAUDO com aviso de revisão: só vale refazer se um dos dois relatórios que ele resume mudou depois dele. */
export const laudoTemNovidade = (laudo, bases) => bases.some((b) => String(b.user_id) === String(laudo.user_id)
  && String(b.imovel_id) === String(laudo.imovel_id) && Date.parse(b.updated_at) > Date.parse(laudo.updated_at));

/** MERCADO sem valor: sem metragem nenhuma a conta nunca fecha. Só repete se a área apareceu no lote ou chegou documento novo. */
export function vazioTemChance(row, { areaLote = 0, ultimoAnexoEm = null } = {}) {
  const m = row?.inputs?.mercadoInputs || {};
  if (Number(m.areaM2) > 0 || Number(m.areaTerrenoM2) > 0 || Number(areaLote) > 0) return true;
  return Date.parse(ultimoAnexoEm || 0) > Date.parse(row.updated_at);
}
