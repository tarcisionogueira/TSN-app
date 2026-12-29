/**
 * api/_nf-regras.js — regras PURAS da nota de venda (22/12). Sem rede e sem Node: o Admin também importa daqui.
 * Teste: scripts/testes/notas-fiscais.mjs.
 */
export const PUBLICACOES = ['livro', 'revista'];
const cent = (v) => Math.round(Number(v) * 100);

/**
 * Divide o valor PAGO nas partes da composição (os números da composição são PROPORÇÕES). Cupom e preço antigo
 * reduzem todas as partes por igual, e a soma das notas é sempre exatamente o valor pago.
 * Com `piso_servico` (29/12, dono), os números são PREÇOS: o desconto sai do serviço até o piso; o que ainda faltar sai da
 * revista e, só por último, dos livros. Preço maior também vai para o serviço.
 * Devolve null quando o item não tem composição: aí ninguém adivinha, a venda aparece com erro no Admin.
 */
export function compor(valor, comp) {
  const total = cent(valor);
  // Preço à vista com divisão própria (29/12, Assessoria de R$ 5.000): livros e revista pelo valor cheio, desconto no serviço.
  comp = comp?.por_valor?.[String(total / 100)] || comp;
  if (!comp || !(total > 0)) return null;
  const partes = ['servico', ...PUBLICACOES].map((k) => [k, Number(comp[k]) || 0]).filter(([, v]) => v > 0);
  const soma = partes.reduce((t, [, v]) => t + v, 0);
  if (!(soma > 0)) return null;
  let resto = total;
  const r = {};
  if (Number(comp.piso_servico) >= 0 && comp.piso_servico != null) {
    let cabe = Math.max(0, total - cent(comp.piso_servico));
    for (const k of PUBLICACOES) { r[k] = Math.min(cent(comp[k] || 0), cabe); cabe -= r[k]; resto -= r[k]; }
    r.servico = resto;
    return resumo(r);
  }
  partes.slice(1).forEach(([k, v]) => { r[k] = Math.round((total * v) / soma); resto -= r[k]; });
  r[partes[0][0]] = resto;
  return resumo(r);
}
function resumo(r) {
  const itens = PUBLICACOES.filter((k) => r[k] > 0).map((k) => ({ publicacao: k, valor: r[k] / 100 }));
  return { servico: (r.servico || 0) / 100, produto: itens.reduce((t, i) => t + cent(i.valor), 0) / 100, itens };
}

export const composicaoDe = (cfg, chave) => cfg?.composicoes?.[chave] || cfg?.composicoes?.[`${String(chave).split(':')[0]}:*`] || null;

/** Código e impostos da nota de serviço DESTE produto: o que está em `composicoes[..].fiscal` vence o padrão `servico`. */
export const servicoDe = (cfg, chave) => ({ ...(cfg?.servico || {}), ...(composicaoDe(cfg, chave)?.fiscal || {}) });

/** O que ainda falta para ligar a emissão (vazio = pronto). */
export function faltaParaLigar(cfg) {
  if (!cfg) return ['configuração nf_emissao'];
  const f = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(cfg.inicio || ''))) f.push('data de início');
  // Cada produto com parte de serviço precisa do código dele (ou do padrão).
  const produtos = Object.entries(cfg.composicoes || {}).filter(([, c]) => Number(c?.servico) > 0);
  if (!produtos.length) f.push('divisão dos produtos');
  const semAlgum = (ok) => produtos.some(([chave]) => !ok(servicoDe(cfg, chave)));
  if (cfg.emissor_servico === 'webiss') {
    const w = cfg.webiss || {};
    if (!['producao', 'homologacao'].includes(w.ambiente)) f.push('ambiente do WebISS');
    if (!w.cnpj || !w.inscricao_municipal || !w.codigo_municipio) f.push('dados da empresa no WebISS');
    if (!w.serie) f.push('série do RPS');
    if (!(Number(w.proximo_rps) > 0)) f.push('próximo número do RPS');
    if (semAlgum((x) => x.item_lista && x.cnae && x.codigo_tributacao)) f.push('códigos do serviço na prefeitura');
    if (semAlgum((x) => Number(x.aliquota_iss) > 0)) f.push('alíquota de ISS');
    // Obrigatórios para quem está fora do Simples: a prefeitura recusou a nota de teste sem eles (L212, 29/12).
    if (semAlgum((x) => x.nbs && x.ibscbs?.cst && x.ibscbs?.cClassTrib && x.ibscbs?.cIndOp)) f.push('NBS e códigos de IBS/CBS do serviço');
  } else {
    if (semAlgum((x) => x.municipalServiceId || x.municipalServiceCode)) f.push('código do serviço');
    if (semAlgum((x) => x.municipalServiceName)) f.push('nome do serviço');
    if (semAlgum((x) => x.taxes)) f.push('impostos da nota de serviço');
  }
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
