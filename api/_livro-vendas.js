/**
 * api/_livro-vendas.js — montagem PURA do livro de vendas do mês (22/12, dono). Sem rede: o teste
 * (scripts/testes/livro-vendas.mjs) chama direto. Quem lê do banco é api/livro-vendas.js.
 *
 * Uma linha por VENDA (não por nota): o que foi vendido, quando, por quanto, por qual gateway, a divisão serviço ×
 * publicação que a nota usa e as notas que já saíram para ela. A holding casa cada venda com o lançamento do extrato
 * que ela já importa pela `chave_holding` (o mesmo formato `bidpro|<banco>|<id>` que ela grava).
 */
import { compor, composicaoDe } from './_nf-regras.js';

const BANCO = { mercadopago: 'Mercado Pago', asaas: 'Asaas' };
const SITUACAO_MP = { approved: 'paga', refunded: 'devolvida', charged_back: 'contestada', in_mediation: 'em_disputa' };
const cent = (v) => Math.round(Number(v || 0) * 100);

/** "2026-11" → intervalo do mês no horário de Brasília (sem horário de verão desde 2019). Inválido → null. */
export function intervaloDoMes(competencia) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(String(competencia || ''));
  if (!m) return null;
  const ano = Number(m[1]), mes = Number(m[2]);
  const prox = mes === 12 ? `${ano + 1}-01` : `${ano}-${String(mes + 1).padStart(2, '0')}`;
  return { desde: new Date(`${competencia}-01T00:00:00-03:00`).toISOString(), ate: new Date(`${prox}-01T00:00:00-03:00`).toISOString() };
}

const chaveHolding = (banco, id) => (banco && id ? `bidpro|${banco}|${id}` : null);

/**
 * Cartão parcelado no Asaas (22/12): cada parcela cai no extrato como um pagamento PRÓPRIO, com id próprio, mês a mês.
 * Com só a chave da 1ª parcela, a holding casava 1 de 12 e via as outras 11 como recebimento sem venda. Aqui a venda
 * leva o parcelamento inteiro: `chaves_holding` tem todas as parcelas, e `total_pago` é o que o cliente pagou — no
 * parcelado com acréscimo é MAIOR que o preço (`valor`), e a diferença (`juros_cliente`) é receita financeira, não venda.
 */
function comParcelamento(banco, valor, parc) {
  if (!parc) return {};
  const total = parc.parcelas.reduce((t, x) => t + cent(x.valor), 0) / 100;
  return {
    parcelamento: parc,
    chaves_holding: parc.parcelas.map((x) => chaveHolding(banco, x.id)),
    total_pago: total,
    juros_cliente: Math.max(0, (cent(total) - cent(valor)) / 100),
  };
}

function divisao(cfg, chave, valor, extras) {
  if (!cfg || extras) return null;
  const d = compor(valor, composicaoDe(cfg, chave));
  return d ? { servico: d.servico, publicacoes: d.itens } : null;
}

/**
 * @param {object} p
 * @param {string} p.competencia
 * @param {object|null} p.cfg  app_config.nf_emissao (null = divisão não calculada)
 * @param {Array} p.compras  compras_produtos pagas no mês
 * @param {Array} p.mps      mp_pagamentos do mês (já sem 'terceiro')
 * @param {Array} p.avulsas  cobrancas_avulsas pagas no mês
 * @param {Array} p.notas    notas_fiscais das vendas acima + as de origem 'asaas' do mês
 * @param {Object} p.nomes   user_id → nome
 * @param {Set} p.contasTeste
 * @param {Object} [p.pagamentoDaAvulsa]  gateway_payment_id → { banco, valor } do pagamento que quitou a cobrança avulsa
 * @param {Object} [p.parcelamentosAsaas] gateway_payment_id → { id, parcelas:[{id, valor, liquido, vencimento, situacao, credito_em}] }
 */
export function montarLivro({ competencia, cfg, compras, mps, avulsas, notas, nomes, contasTeste, pagamentoDaAvulsa = {}, parcelamentosAsaas = {} }) {
  const notasDe = new Map();
  for (const n of notas) {
    const k = `${n.origem}|${n.origem_id}`;
    if (!notasDe.has(k)) notasDe.set(k, []);
    notasDe.get(k).push({ tipo: n.tipo, valor: Number(n.valor), situacao: n.status, numero: n.numero || null,
      emitida_em: n.emitida_em || null, emissor: n.emissor || null, ambiente: n.ambiente || null, pdf_url: n.pdf_url || null });
  }
  const teste = (uid) => uid && contasTeste.has(uid);
  const vendas = [];
  const comprasPorPagamento = new Set();

  for (const c of compras) {
    if (teste(c.user_id)) continue;
    if (c.gateway_payment_id) comprasPorPagamento.add(String(c.gateway_payment_id));
    const banco = BANCO[c.gateway] || c.gateway || null;
    const chave = `${c.produto_tipo}:${c.produto_id}`;
    const extras = Array.isArray(c.itens_extras) ? c.itens_extras.length > 0 : !!c.itens_extras && Object.keys(c.itens_extras).length > 0;
    vendas.push({
      origem: 'compra', id: String(c.id), data: c.pago_em, produto: chave, descricao: c.produto_tipo,
      cliente_id: c.user_id || null, cliente_nome: nomes[c.user_id] || null,
      banco, id_extrato: c.gateway_payment_id ? String(c.gateway_payment_id) : null, chave_holding: chaveHolding(banco, c.gateway_payment_id),
      valor: Number(c.valor), valor_liquido: c.valor_liquido == null ? null : Number(c.valor_liquido),
      situacao: c.status === 'ativo' ? 'paga' : c.status, divisao: divisao(cfg, chave, c.valor, extras),
      notas: notasDe.get(`compra|${c.id}`) || [],
      ...comParcelamento(banco, c.valor, parcelamentosAsaas[String(c.gateway_payment_id)]),
    });
  }

  for (const m of mps) {
    if (teste(m.user_id)) continue;
    const situacao = SITUACAO_MP[m.status];
    if (!situacao) continue;                                   // recusado, cancelado, pendente: não é venda
    const id = String(m.mp_payment_id);
    if (comprasPorPagamento.has(id) || m.compra_id) continue;                      // já entrou como compra
    // Pagamento de cobrança avulsa NUNCA é venda à parte: a venda é a cobrança, no mês em que ela foi dada como paga.
    // (O Registro simples de 10/2026 foi pago no MP em 07/10 e a cobrança só virou "paga" em 08/11: contar os dois
    // somaria a mesma venda em outubro e em novembro.)
    if (m.cobranca_id || m.tipo === 'cobranca_avulsa') continue;
    const chave = m.plano_key ? `plano:${m.plano_key}` : (m.tipo || 'avulso');
    vendas.push({
      origem: 'mp', id, data: m.aprovado_em || m.criado_em, produto: chave, descricao: m.descricao || chave,
      cliente_id: m.user_id || null, cliente_nome: nomes[m.user_id] || null,
      banco: 'Mercado Pago', id_extrato: id, chave_holding: chaveHolding('Mercado Pago', id),
      valor: Number(m.valor), valor_liquido: null, situacao,
      divisao: m.plano_key ? divisao(cfg, chave, m.valor, false) : null,
      notas: notasDe.get(`mp|${id}`) || [],
    });
  }

  for (const a of avulsas) {
    const gpid = a.gateway_payment_id ? String(a.gateway_payment_id) : null;
    const pg = gpid ? pagamentoDaAvulsa[gpid] : null;
    vendas.push({
      origem: 'avulsa', id: String(a.id), data: a.pago_em, produto: a.produto_key || 'cobranca_avulsa', descricao: a.descricao || null,
      cliente_id: null, cliente_nome: a.destinatario_nome || null,
      banco: pg?.banco || null, id_extrato: gpid, chave_holding: chaveHolding(pg?.banco, gpid),
      valor: Number(a.valor), valor_liquido: null, valor_no_gateway: pg ? Number(pg.valor) : null, situacao: 'paga', divisao: null,
      notas: notasDe.get(`avulsa|${a.id}`) || [],
    });
  }

  // Assinatura paga pelo Asaas não tem tabela própria: só existe aqui pela fila de notas (o webhook a grava).
  const asaas = new Map();
  for (const n of notas.filter((x) => x.origem === 'asaas')) {
    if (teste(n.user_id)) continue;
    const v = asaas.get(n.origem_id) || { n, total: 0 };
    v.total += cent(n.valor);
    asaas.set(n.origem_id, v);
  }
  for (const [id, { n, total }] of asaas) {
    vendas.push({
      origem: 'asaas', id: String(id), data: n.created_at, produto: n.chave || null, descricao: n.chave || null,
      cliente_id: n.user_id || null, cliente_nome: nomes[n.user_id] || null,
      banco: 'Asaas', id_extrato: String(id), chave_holding: chaveHolding('Asaas', id),
      valor: total / 100, valor_liquido: null,
      situacao: (notasDe.get(`asaas|${id}`) || []).every((x) => x.situacao === 'cancelada') ? 'devolvida' : 'paga',
      divisao: null, notas: notasDe.get(`asaas|${id}`) || [],
    });
  }

  for (const v of vendas) {
    if (!v.chaves_holding) v.chaves_holding = v.chave_holding ? [v.chave_holding] : [];
    if (v.total_pago == null) v.total_pago = v.valor;
    if (v.juros_cliente == null) v.juros_cliente = 0;
  }
  vendas.sort((x, y) => String(x.data).localeCompare(String(y.data)));
  const pagas = vendas.filter((v) => v.situacao === 'paga');
  const soma = (arr, f) => arr.reduce((t, v) => t + cent(f(v)), 0) / 100;
  const resumo = {
    vendas: vendas.length,
    pagas: pagas.length,
    bruto_pago: soma(pagas, (v) => v.valor),
    juros_cliente: soma(pagas, (v) => v.juros_cliente),
    servico: soma(pagas.filter((v) => v.divisao), (v) => v.divisao.servico),
    publicacoes: soma(pagas.filter((v) => v.divisao), (v) => v.divisao.publicacoes.reduce((t, i) => t + Number(i.valor), 0)),
    sem_divisao: pagas.filter((v) => !v.divisao).length,
    com_nota_emitida: pagas.filter((v) => v.notas.some((n) => n.situacao === 'emitida' && n.ambiente === 'producao')).length,
    sem_nota: pagas.filter((v) => !v.notas.some((n) => n.situacao === 'emitida' && n.ambiente === 'producao')).length,
  };
  return { competencia, vendas, resumo };
}
