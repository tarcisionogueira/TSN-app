/**
 * api/_nf-regras.js — regras PURAS da nota de venda (22/12). Sem rede e sem Node: o Admin também importa daqui.
 * Teste: scripts/testes/notas-fiscais.mjs.
 */
export const PUBLICACOES = ['livro', 'revista'];
const cent = (v) => Math.round(Number(v) * 100);

/**
 * Divide o valor PAGO nas partes da composição (os números da composição são PROPORÇÕES). Cupom e preço antigo
 * reduzem todas as partes por igual, e a soma das notas é sempre exatamente o valor pago.
 * Devolve null quando o item não tem composição: aí ninguém adivinha, a venda aparece com erro no Admin.
 */
export function compor(valor, comp) {
  const total = cent(valor);
  if (!comp || !(total > 0)) return null;
  const partes = ['servico', ...PUBLICACOES].map((k) => [k, Number(comp[k]) || 0]).filter(([, v]) => v > 0);
  const soma = partes.reduce((t, [, v]) => t + v, 0);
  if (!(soma > 0)) return null;
  let resto = total;
  const r = {};
  partes.slice(1).forEach(([k, v]) => { r[k] = Math.round((total * v) / soma); resto -= r[k]; });
  r[partes[0][0]] = resto;
  const itens = PUBLICACOES.filter((k) => r[k] > 0).map((k) => ({ publicacao: k, valor: r[k] / 100 }));
  return { servico: (r.servico || 0) / 100, produto: itens.reduce((t, i) => t + cent(i.valor), 0) / 100, itens };
}

export const composicaoDe = (cfg, chave) => cfg?.composicoes?.[chave] || cfg?.composicoes?.[`${String(chave).split(':')[0]}:*`] || null;

/** O que ainda falta para ligar a emissão (vazio = pronto). */
export function faltaParaLigar(cfg) {
  if (!cfg) return ['configuração nf_emissao'];
  const f = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(cfg.inicio || ''))) f.push('data de início');
  if (!cfg.servico?.municipalServiceId && !cfg.servico?.municipalServiceCode) f.push('código do serviço');
  if (!cfg.servico?.municipalServiceName) f.push('nome do serviço');
  if (!cfg.servico?.taxes) f.push('impostos da nota de serviço');
  for (const k of PUBLICACOES) if (!cfg.publicacoes?.[k]?.base_produto_id) f.push(`cadastro de ${k} no Base`);
  return f;
}

const BASE_OK = ['ENVIADA', 'EMITIDA', 'NOTA_AUTORIZADA_DFE', 'ENVIO_CARTA_CORRECAO'];
const BASE_ERRO = ['NEGADA', 'DENEGADA', 'ERRO_ENVIO', 'REJEITADA', 'AJUSTES_NECESSARIOS', 'INUTILIZADA'];
export function statusBase(s) {
  if (s === 'CANCELADA') return 'cancelada';
  return BASE_OK.includes(s) ? 'emitida' : BASE_ERRO.includes(s) ? 'erro' : 'processando';
}
export function statusAsaas(s) {
  if (s === 'CANCELED') return 'cancelada';
  // Cancelamento recusado ou em andamento: a nota continua valendo.
  if (['AUTHORIZED', 'PROCESSING_CANCELLATION', 'CANCELLATION_DENIED'].includes(s)) return 'emitida';
  return s === 'ERROR' ? 'erro' : 'processando';
}
