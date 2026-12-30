/**
 * api/_notas-fiscais.js — emissão das notas de venda (22/12, dono). Carona do reconciliar-assinaturas-cron (de hora
 * em hora; a Vercel está no teto de 100 crons).
 *
 *   venda paga → compor() → até 2 linhas em notas_fiscais → serviço: WebISS (ou Asaas, `emissor_servico`) · livro/revista: Base (NF-e)
 *
 * Decisões:
 *  - Nota AVULSA para o cliente (`customer`), sem vínculo com a cobrança: a do Asaas vinculada nasce para o total da
 *    cobrança e as vendas pelo Mercado Pago não têm cobrança lá. No Base, o pedido vai sem `orderPayments` pelo mesmo
 *    motivo (e para não criar um recebimento a mais no financeiro). A emissão AUTOMÁTICA do painel fica desligada.
 *  - Nunca duplicar nota: antes de emitir, procura pelo que já existe (externalReference no Asaas; pedido gravado +
 *    Idempotency-Key no Base). Se não consegue conferir, não emite.
 *  - WebISS: o número do RPS é reservado ANTES do envio e a prefeitura recusa número repetido; reenviar é seguro.
 *  - Venda devolvida: a nota do WebISS é cancelada aqui (`webiss.cancelar_devolucao`); recusou, fica `cancelar` e avisa.
 *    As do Asaas e do Base só avisam.
 */
import { createHmac } from 'node:crypto';
import { supabase } from './_webhook-core.js';
import { cpfDoRegistro } from './_cpf.js';
import { aPartirDoPerfil, faltando, COLUNAS_PERFIL_NF } from './_dados-nf.js';
import { alertarErro } from './_error-alert.js';
import * as webiss from './_webiss.js';
import { lerCertificado } from './_certificado-nf.js';
import { compor, composicaoDe, servicoDe, faltaParaLigar, statusBase, statusAsaas } from './_nf-regras.js';

const LOTE = 15, MAX_TENTATIVAS = 5, JANELA_DIAS = 45;
const agora = () => new Date().toISOString();
const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const enc = encodeURIComponent;
const pausa = () => new Promise((r) => setTimeout(r, process.env.VERCEL_ENV === 'test' ? 0 : 4000)); // o WebISS bloqueia pedidos em rajada (22/12)

class Recusa extends Error {}         // o fornecedor entendeu e disse não: repetir igual não resolve
class Transitorio extends Error {}    // rede, 5xx, limite: tenta na próxima hora

async function chamar(url, chave, { method = 'GET', body, headers = {} } = {}) {
  let r;
  try {
    r = await fetch(url, {
      method, headers: { access_token: chave, 'Content-Type': 'application/json', 'User-Agent': 'app-notas', ...headers },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
    });
  } catch (e) { throw new Transitorio(`sem resposta: ${e.message}`); }
  const txt = await r.text().catch(() => '');
  const rota = `${method} ${new URL(url).pathname}`;
  if (!r.ok) {
    const m = `HTTP ${r.status} em ${rota}: ${txt.slice(0, 300)}`;
    // 401/403 é chave, não a nota: não queima a nota por isso.
    throw r.status >= 500 || [401, 403, 408, 409, 429].includes(r.status) ? new Transitorio(m) : new Recusa(m);
  }
  try { return txt ? JSON.parse(txt) : {}; } catch { throw new Transitorio(`resposta ilegível em ${rota}`); }
}
const asaas = (path, o) => chamar(`${process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com' : 'https://api.asaas.com'}/v3${path}`, (process.env.ASAAS_API_KEY || '').trim(), o);
const base = (cfg, path, o) => chamar(`${cfg.ambiente === 'sandbox' ? 'https://api-sandbox.baseerp.com.br' : 'https://api.baseerp.com.br'}/api/v2${path}`, (process.env.BASE_API_KEY || '').trim(), o);

export async function lerConfigNF() {
  const { data, error } = await supabase.from('app_config').select('value').eq('key', 'nf_emissao').maybeSingle();
  if (error) throw new Error(`config nf_emissao ilegível: ${error.message}`);
  return data?.value ? JSON.parse(data.value) : null;
}

/**
 * Ambiente em que a nota deste TIPO vai sair: cada emissor tem o seu. Até 22/12 toda linha gravava `cfg.ambiente` (o do
 * Base): com o WebISS em homologação, a nota de serviço de teste nascia marcada como "producao", reservava o RPS da
 * sequência REAL e deixava a venda verdadeira como "emitida" para sempre (a chave é origem+origem_id+tipo).
 */
export function ambienteDaNota(cfg, tipo) {
  if (tipo !== 'servico') return cfg.ambiente;
  if (cfg.emissor_servico === 'webiss') return cfg.webiss?.ambiente;
  return process.env.ASAAS_ENV === 'sandbox' ? 'sandbox' : 'producao';
}
export const AMBIENTES_DE_TESTE = new Set(['homologacao', 'sandbox']);

/** A nota descreve o que ESTA venda entregou: a de 17/12 deu acesso até 17/05/2027, e a frase padrão dizia "1 ano". Puro. */
export function descricaoDoServico(descricao, acessoAte) {
  const t = descricao || 'Serviços BidPro Brasil';
  const dia = String(acessoAte || '').slice(0, 10);
  return /^\d{4}-\d\d-\d\d$/.test(dia) ? t.replace(/com 1 ano de acesso ao sistema BidPro/i, `com acesso ao sistema BidPro até ${dia.split('-').reverse().join('/')}`) : t;
}

/** Linhas de nota de UMA venda (puro). Sem composição → uma linha com erro e
 * tentativas = -1 (o "Tentar de novo" recusa: sairia tudo como serviço). */
export function linhasDaVenda(cfg, { origem, origem_id, user_id, chave, valor, extras, acesso_ate }) {
  const v = Number(valor);
  if (!(v > 0)) return [];
  const comp = composicaoDe(cfg, chave);
  const d = extras ? null : compor(v, comp);
  const b = { origem, origem_id: String(origem_id), user_id, chave };
  if (!d) {
    return [{ ...b, ambiente: ambienteDaNota(cfg, 'servico'), tipo: 'servico', valor: v, itens: [], status: 'erro', tentativas: -1, descricao: chave,
      erro: extras ? 'Venda com itens adicionais: defina a divisão desta compra.' : `Sem divisão definida para ${chave}.` }];
  }
  return [
    d.servico > 0 && { ...b, ambiente: ambienteDaNota(cfg, 'servico'), tipo: 'servico', valor: d.servico, itens: [], status: 'pendente', erro: null, descricao: descricaoDoServico(comp.descricao, acesso_ate) },
    d.produto > 0 && { ...b, ambiente: ambienteDaNota(cfg, 'produto'), tipo: 'produto', valor: d.produto, itens: d.itens, status: 'pendente', erro: null, descricao: d.itens.map((i) => cfg.publicacoes?.[i.publicacao]?.nome || i.publicacao).join(' + ') },
  ].filter(Boolean);
}

/** Ids de `app_config.contas_teste`. Ilegível → lança: sem saber quem é teste, não dá para separar os ambientes. */
export async function lerContasTeste() {
  const { data, error } = await supabase.from('app_config').select('value').eq('key', 'contas_teste').maybeSingle();
  if (error) throw new Error(`contas de teste ilegíveis: ${error.message}`);
  let lista;
  try { lista = data?.value ? JSON.parse(data.value) : []; } catch { throw new Error('contas de teste ilegíveis: formato inválido'); }
  if (!Array.isArray(lista)) throw new Error('contas de teste ilegíveis: não é uma lista');
  return new Set(lista.map((e) => (typeof e === 'string' ? e : e?.id)).filter(Boolean));
}

/**
 * Ambiente de teste só emite para conta de teste, e produção só para cliente de verdade. Assim a venda real nunca é
 * "gasta" num teste (fica para quando o emissor for para produção) e a conta de teste nunca leva nota fiscal real.
 */
export const linhaDoAmbienteCerto = (linha, contasTeste) => AMBIENTES_DE_TESTE.has(linha.ambiente) === contasTeste.has(linha.user_id);

async function gravarVendas(cfg, vendas) {
  const todas = vendas.flatMap((v) => linhasDaVenda(cfg, v));
  if (!todas.length) return 0;
  const contasTeste = await lerContasTeste();
  const linhas = todas.filter((l) => linhaDoAmbienteCerto(l, contasTeste));
  if (!linhas.length) return 0;
  const { data, error } = await supabase.from('notas_fiscais')
    .upsert(linhas, { onConflict: 'origem,origem_id,tipo', ignoreDuplicates: true }).select('id');
  if (error) throw new Error(`fila de notas: ${error.message}`);
  return data?.length || 0;
}

/** Assinatura paga pelo Asaas (não há tabela própria desses pagamentos; o webhook avisa). Nunca lança. */
export async function registrarVendaAsaas({ id, user_id, plano, valor }) {
  try {
    const cfg = await lerConfigNF();
    if (!cfg?.ativo || !user_id || hojeBR() < String(cfg.inicio)) return;
    // O webhook devolve `top2` para os dois ciclos; o Pro mensal nunca passou de R$ 99,90 e o anual começa em R$ 449,90.
    const chave = plano === 'top2' && Number(valor) > 200 ? 'plano:top2_anual' : `plano:${plano}`;
    await gravarVendas(cfg, [{ origem: 'asaas', origem_id: id, user_id, chave, valor }]);
  } catch (e) { alertarErro({ rota: 'notas-fiscais', erro: `assinatura Asaas fora da fila: ${e.message}`, extra: { pagamento: id } }); }
}

/** Assinatura paga no Asaas e devolvida: a nota acompanha. Nunca lança (o webhook segue). */
export async function registrarDevolucaoAsaas(id) {
  try {
    const { data, error } = await supabase.from('notas_fiscais').select('id,status').eq('origem', 'asaas').eq('origem_id', String(id));
    if (error) throw new Error(error.message);
    for (const n of data) await devolver(n);
  } catch (e) { alertarErro({ rota: 'notas-fiscais', erro: `devolução sem refletir na nota: ${e.message}`, extra: { pagamento: id } }); }
}

async function enfileirar(cfg) {
  const janela = new Date(Date.now() - JANELA_DIAS * 864e5).toISOString();
  const inicio = `${cfg.inicio}T00:00:00-03:00`;
  const desde = new Date(inicio) > new Date(janela) ? new Date(inicio).toISOString() : janela;
  const c = await supabase.from('compras_produtos').select('id,user_id,produto_tipo,produto_id,valor,itens_extras,plano_concedido_ate')
    .eq('status', 'ativo').gt('valor', 0).in('gateway', ['asaas', 'mercadopago']).gte('pago_em', desde).order('pago_em', { ascending: false }).limit(500);
  if (c.error) throw new Error(`compras: ${c.error.message}`);
  const m = await supabase.from('mp_pagamentos').select('mp_payment_id,user_id,plano_key,valor')
    .eq('status', 'approved').not('plano_key', 'is', null).not('user_id', 'is', null).gte('criado_em', desde).order('criado_em', { ascending: false }).limit(1000);
  if (m.error) throw new Error(`mensalidades: ${m.error.message}`);
  return gravarVendas(cfg, [
    ...c.data.map((x) => ({ origem: 'compra', origem_id: x.id, user_id: x.user_id, chave: `${x.produto_tipo}:${x.produto_id}`, valor: x.valor, acesso_ate: x.plano_concedido_ate,
      extras: Array.isArray(x.itens_extras) ? x.itens_extras.length > 0 : !!x.itens_extras && Object.keys(x.itens_extras).length > 0 })),
    ...m.data.map((x) => ({ origem: 'mp', origem_id: x.mp_payment_id, user_id: x.user_id, chave: `plano:${x.plano_key}`, valor: x.valor })),
  ]);
}

async function salvar(id, campos) {
  const { data, error } = await supabase.from('notas_fiscais').update({ ...campos, updated_at: agora() }).eq('id', id).select('id');
  if (error || !data?.length) throw new Error(`gravar nota ${id}: ${error?.message || 'linha não encontrada'}`);
}

// Venda devolvida: a nota que não saiu é descartada; a que saiu (ou pode ter saído) vai para `cancelar`.
async function devolver(n) {
  if (['cancelar', 'cancelada'].includes(n.status)) return;
  const saiu = ['enviando', 'processando', 'emitida'].includes(n.status) || n.rps_numero;
  await salvar(n.id, saiu ? { status: 'cancelar', tentativas: 0, erro: 'Venda devolvida depois da nota: cancelar ou emitir devolução.' } : { status: 'cancelada', erro: 'Venda devolvida antes da nota.' });
  if (saiu) alertarErro({ rota: 'notas-fiscais', erro: 'Venda devolvida com nota emitida: cancelar a nota', extra: { nota: n.id } });
}
async function tratarEstornos() {
  const { data: notas, error } = await supabase.from('notas_fiscais').select('id,origem,origem_id,status,rps_numero')
    .in('origem', ['compra', 'mp']).in('status', ['aguardando_dados', 'pendente', 'erro', 'processando', 'emitida'])
    .gte('created_at', new Date(Date.now() - 120 * 864e5).toISOString()).order('created_at', { ascending: false }).limit(1000);
  if (error) throw new Error(`estornos: ${error.message}`);
  const devolvidas = new Set();
  for (const [origem, tabela, col, st] of [['compra', 'compras_produtos', 'id', ['estornado', 'cancelado']], ['mp', 'mp_pagamentos', 'mp_payment_id', ['refunded', 'charged_back', 'cancelled']]]) {
    const ids = [...new Set(notas.filter((n) => n.origem === origem).map((n) => n.origem_id))];
    for (let i = 0; i < ids.length; i += 100) {
      const r = await supabase.from(tabela).select(col).in(col, ids.slice(i, i + 100)).in('status', st);
      if (r.error) throw new Error(`estornos ${tabela}: ${r.error.message}`);
      r.data.forEach((x) => devolvidas.add(`${origem}:${x[col]}`));
    }
  }
  for (const n of notas.filter((x) => devolvidas.has(`${x.origem}:${x.origem_id}`))) await devolver(n);
}

// ── WebISS ──
const cfgWebiss = (cfg) => ({ ...cfg.webiss, cnpj: String(cfg.webiss?.cnpj || '').replace(/\D/g, '') });
async function certificado() {
  let c;
  try { c = await lerCertificado(); } catch (e) { throw new Transitorio(e.message); }
  if (!c) throw new Transitorio('certificado digital ainda não enviado no Admin');
  return c;
}
async function codigoMunicipio(cidade, uf) {
  const norm = cidade.normalize('NFD').toLowerCase().replace(/[^a-z0-9]/g, '');
  const { data, error } = await supabase.from('cidade_socio').select('ibge_codigo').eq('nivel', 'cidade').eq('cidade_norm', norm).eq('uf', uf);
  if (error) throw new Transitorio(`código da cidade: ${error.message}`);
  if (data.length !== 1) throw new Recusa(`Cidade não reconhecida: ${cidade}/${uf}. Corrija o endereço do cliente.`);
  return data[0].ibge_codigo;
}
const camposWebiss = (nf) => ({ status: nf.cancelada ? 'cancelada' : 'emitida', externo_id: nf.numero, numero: nf.numero, codigo_verificacao: nf.codigo_verificacao, xml: nf.xml, erro: null, emitida_em: agora() });
/** Nota achada pelo RPS: só vale se for DESTA venda (o mesmo número pode ter sido usado à mão no portal). */
function conferirDona(nf, nota, doc) {
  const outra = (nf.valor && Math.abs(nf.valor - Number(nota.valor)) > 0.009) || (doc && nf.doc_tomador && nf.doc_tomador !== doc);
  if (outra) throw Object.assign(new Recusa(`O RPS ${nota.rps_serie}/${nota.rps_numero} já foi usado em outra nota. Ajuste o próximo número e tente de novo.`), { liberar: { rps_numero: null, emissor: null } });
  return nf;
}
async function emitirServicoWebiss(cfg, nota, t) {
  const w = cfgWebiss(cfg), s = servicoDe(cfg, nota.chave), cert = await certificado();
  const codigoMunicipioTomador = await codigoMunicipio(t.cidade, t.uf);
  const { data: numero, error } = await supabase.rpc('nf_reservar_rps', { p_id: nota.id, p_serie: String(w.serie), p_inicio: Number(w.proximo_rps) });
  if (error || !(Number(numero) > 0)) throw new Transitorio(`reservar RPS: ${error?.message || 'sem número'}`);
  const n = { ...nota, rps_numero: Number(numero), rps_serie: nota.rps_serie || String(w.serie) };
  await pausa();
  try {
    const nf = await webiss.gerar(w, cert, { numero: n.rps_numero, serie: n.rps_serie, data: hojeBR(), valor: nota.valor, descricao: nota.descricao, s, tomador: t, codigoMunicipioTomador });
    if (nf) return camposWebiss(nf);
  } catch (e) {
    if (!webiss.rpsRepetido(e)) throw e.transitorio ? new Transitorio(e.message) : new Recusa(e.message);
    // A nota já saiu numa tentativa anterior: buscar, nunca emitir de novo.
    let nf = null;
    await pausa();
    try { nf = await webiss.consultarPorRps(w, { numero: n.rps_numero, serie: n.rps_serie }); } catch (e2) { console.error('[notas-fiscais] consulta do RPS', e2.message); }
    if (nf) return camposWebiss(conferirDona(nf, n, t.doc));
  }
  return { status: 'processando', erro: null }; // acompanhar() consulta pelo RPS (a prefeitura só responde à noite)
}
async function cancelarWebiss(cfg) {
  if (!cfg.webiss?.cancelar_devolucao) return;
  const { data, error } = await supabase.from('notas_fiscais').select('id,numero,valor,tentativas,rps_serie,rps_numero')
    .eq('status', 'cancelar').eq('emissor', 'webiss').lt('tentativas', MAX_TENTATIVAS).order('updated_at', { ascending: true }).limit(LOTE);
  if (error) throw new Error(`cancelamentos: ${error.message}`);
  if (!data.length) return;
  const w = cfgWebiss(cfg), cert = await certificado();
  for (const n of data) {
    try {
      let numero = n.numero;
      await pausa();
      if (!numero) {
        const nf = await webiss.consultarPorRps(w, { numero: n.rps_numero, serie: n.rps_serie });
        numero = nf && conferirDona(nf, n).numero;
        if (!numero) throw new webiss.ErroWebiss('nota ainda não localizada na prefeitura', { transitorio: true });
        await salvar(n.id, { numero, externo_id: numero, xml: nf.xml, codigo_verificacao: nf.codigo_verificacao });
        if (nf.cancelada) { await salvar(n.id, { status: 'cancelada', erro: null }); continue; }
        await pausa();
      }
      await webiss.cancelar(w, cert, numero);
      await salvar(n.id, { status: 'cancelada', erro: 'Venda devolvida: nota cancelada na prefeitura.' });
    } catch (e) {
      const tentativas = e.transitorio ? n.tentativas : MAX_TENTATIVAS;
      await salvar(n.id, { tentativas, erro: `Cancelamento pendente: ${e.message}`.slice(0, 500) });
      if (!e.transitorio) alertarErro({ rota: 'notas-fiscais', erro: 'A prefeitura recusou o cancelamento da nota', extra: { nota: n.id } });
    }
  }
}

async function tomador(userId) {
  const { data: p, error } = await supabase.from('perfis').select(COLUNAS_PERFIL_NF).eq('id', userId).maybeSingle();
  if (error) throw new Transitorio(`perfil: ${error.message}`);
  if (!p) return null;
  const { data: u, error: e2 } = await supabase.auth.admin.getUserById(userId);
  if (e2) throw new Transitorio(`conta: ${e2.message}`);
  return aPartirDoPerfil(p, { cpf: await cpfDoRegistro(p), email: u?.user?.email || '' });
}

async function emitirServico(cfg, nota, t) {
  const ja = await asaas(`/invoices?externalReference=${enc(nota.id)}`);
  if (!Array.isArray(ja.data)) throw new Transitorio('não consegui conferir se a nota já existe');
  let nf = ja.data.find((x) => x.status !== 'CANCELED');
  if (nf?.status === 'ERROR') nf = await asaas(`/invoices/${nf.id}/authorize`, { method: 'POST' });
  if (!nf) {
    const cad = { name: t.nome, cpfCnpj: t.doc, email: t.email, postalCode: t.cep, address: t.logradouro, addressNumber: t.numero, complement: t.complemento || undefined, province: t.bairro };
    const achado = await asaas(`/customers?cpfCnpj=${enc(t.doc)}`);
    if (!Array.isArray(achado.data)) throw new Transitorio('não consegui conferir o cliente no Asaas');
    const cliente = achado.data[0]
      ? await asaas(`/customers/${achado.data[0].id}`, { method: 'PUT', body: cad })
      : await asaas('/customers', { method: 'POST', body: { ...cad, notificationDisabled: true } });
    const s = servicoDe(cfg, nota.chave);
    nf = await asaas('/invoices', { method: 'POST', body: {
      customer: cliente.id, externalReference: nota.id, value: Number(nota.valor), deductions: 0, effectiveDate: hojeBR(),
      serviceDescription: nota.descricao, observations: 'Livros e revistas digitais desta compra constam em nota própria.',
      municipalServiceId: s.municipalServiceId || undefined, municipalServiceCode: s.municipalServiceCode || undefined,
      municipalServiceName: s.municipalServiceName, taxes: s.taxes,
    } });
  }
  return camposAsaas(nf);
}
function camposAsaas(nf) {
  const status = statusAsaas(nf.status);
  return { status, externo_id: String(nf.id), numero: nf.number ? String(nf.number) : null, pdf_url: nf.pdfUrl || null, xml_url: nf.xmlUrl || null,
    erro: status === 'erro' ? String(nf.statusDescription || 'O Asaas recusou a nota.').slice(0, 500) : null, ...(status === 'emitida' ? { emitida_em: agora() } : {}) };
}

async function emitirProduto(cfg, nota, t) {
  let pedido = nota.externo_id;
  if (!pedido) {
    const end = { postalCode: t.cep, address: t.logradouro, addressNumber: t.numero, complement: t.complemento || undefined, province: t.bairro, cityName: t.cidade, stateAbbrev: t.uf, country: 'Brasil' };
    const cad = { name: t.nome, cpfCnpj: t.doc, email: t.email, billingAddress: end, taxInformation: { typeOfTaxPayer: 'NAO_CONTRIBUINTE', finalConsumer: true } };
    const achado = await base(cfg, `/customers?cpfCnpj=${enc(t.doc)}`);
    const lista = Array.isArray(achado) ? achado : achado.content || achado.data;
    if (!Array.isArray(lista)) throw new Transitorio('não consegui conferir o cliente no Base');
    const cliente = lista[0]
      ? await base(cfg, `/customers/${lista[0].id}`, { method: 'PUT', body: cad })
      : await base(cfg, '/customers', { method: 'POST', body: cad, headers: { 'Idempotency-Key': `cli-${nota.id}` } });
    const customerId = cliente.id || lista[0]?.id;
    if (!customerId) throw new Transitorio('o Base não devolveu o cliente');
    const novo = await base(cfg, '/salesOrders', { method: 'POST', headers: { 'Idempotency-Key': nota.id }, body: {
      issueDate: hojeBR(), customerId, externalReference: nota.id, typeOfShipping: 'SEM_FRETE',
      orderItems: nota.itens.map((i) => {
        const p = cfg.publicacoes[i.publicacao];
        return { productId: Number(p.base_produto_id), unitPrice: i.valor, quantity: 1, ...(p.cClassTrib ? { cClassTrib: p.cClassTrib } : {}) };
      }),
    } });
    if (!novo.id) throw new Transitorio('o Base não devolveu o pedido');
    pedido = String(novo.id);
    await salvar(nota.id, { externo_id: pedido }); // antes da nota: se cair aqui, a próxima rodada continua deste pedido
  }
  const atual = await base(cfg, `/salesOrders/${pedido}`);
  let s = atual;
  if (!atual.invoiceId) s = await base(cfg, `/salesOrders/${pedido}/invoice`, { method: 'POST', body: { type: '55' } });
  else if (statusBase(atual.invoiceStatus) === 'erro') s = await base(cfg, `/salesOrders/${pedido}/invoiceReissue`, { method: 'PUT' });
  return camposBase(s, pedido);
}
function camposBase(s, pedido) {
  const status = statusBase(s.invoiceStatus);
  return { status, externo_id: String(pedido), numero: s.invoiceNumber ? String(s.invoiceNumber) : null,
    erro: status === 'erro' ? `Nota recusada (${s.invoiceStatus}). O motivo aparece no Base.` : null, ...(status === 'emitida' ? { emitida_em: agora() } : {}) };
}

// Nota que já começou num emissor termina nele: trocar a configuração no meio não pode gerar a segunda.
const porWebiss = (cfg, nota) => (nota.emissor ? nota.emissor === 'webiss' : cfg.emissor_servico === 'webiss' && !nota.externo_id);

async function emitirUma(cfg, nota) {
  const { data: dono, error } = await supabase.from('notas_fiscais').update({ status: 'enviando', updated_at: agora() })
    .eq('id', nota.id).eq('status', nota.status).select('id');
  if (error) throw new Error(`reservar nota: ${error.message}`);
  if (!dono.length) return 'outra_rodada';
  try {
    const t = nota.user_id ? await tomador(nota.user_id) : null;
    const f = t ? faltando(t) : ['cadastro do cliente'];
    if (f.length) { await salvar(nota.id, { status: 'aguardando_dados', erro: `Falta: ${f.join(', ')}` }); return 'aguardando_dados'; }
    const campos = nota.tipo !== 'servico' ? await emitirProduto(cfg, nota, t) : porWebiss(cfg, nota) ? await emitirServicoWebiss(cfg, nota, t) : await emitirServico(cfg, nota, t);
    await salvar(nota.id, campos);
    if (campos.status === 'erro') alertarErro({ rota: 'notas-fiscais', erro: `Nota de ${nota.tipo} recusada`, extra: { nota: nota.id } });
    return campos.status;
  } catch (e) {
    const n = (nota.tentativas || 0) + 1;
    const parar = e instanceof Recusa || n >= MAX_TENTATIVAS;
    await salvar(nota.id, { status: parar ? 'erro' : 'pendente', tentativas: n, erro: String(e.message).slice(0, 500), ...e.liberar });
    if (parar) alertarErro({ rota: 'notas-fiscais', erro: `Nota de ${nota.tipo} parou`, extra: { nota: nota.id } });
    return parar ? 'erro' : 'tentar_de_novo';
  }
}

async function acompanhar(cfg) {
  const { data, error } = await supabase.from('notas_fiscais').select('id,tipo,valor,emissor,rps_serie,rps_numero,externo_id,created_at')
    .eq('status', 'processando').order('updated_at', { ascending: true }).limit(LOTE);
  if (error) throw new Error(`acompanhar: ${error.message}`);
  for (const n of data) {
    try {
      if (n.emissor === 'webiss') {
        await pausa();
        const nf = await webiss.consultarPorRps(cfgWebiss(cfg), { numero: n.rps_numero, serie: n.rps_serie });
        if (nf) await salvar(n.id, camposWebiss(conferirDona(nf, n)));
        continue;
      }
      const c = n.tipo === 'servico' ? camposAsaas(await asaas(`/invoices/${enc(n.externo_id)}`)) : camposBase(await base(cfg, `/salesOrders/${enc(n.externo_id)}`), n.externo_id);
      await salvar(n.id, c);
      if (c.status === 'erro') alertarErro({ rota: 'notas-fiscais', erro: `Nota de ${n.tipo} recusada`, extra: { nota: n.id } });
      else if (c.status === 'processando' && Date.now() - new Date(n.created_at) > 3 * 864e5) alertarErro({ rota: 'notas-fiscais', erro: 'Nota parada em processamento há mais de 3 dias', extra: { nota: n.id } });
    } catch (e) {
      console.error('[notas-fiscais] acompanhar', n.id, e.message);
      if (e instanceof Recusa) await salvar(n.id, { status: 'erro', erro: e.message.slice(0, 500), ...e.liberar });
      else if (Date.now() - new Date(n.created_at) > 3 * 864e5) alertarErro({ rota: 'notas-fiscais', erro: 'Nota sem retorno há mais de 3 dias', extra: { nota: n.id } });
    }
  }
}

/** Token do aviso do Base: deriva da chave, para não existir mais um segredo a cadastrar. Chave trocada = recriar o webhook. */
export const tokenWebhookBase = () => {
  const k = (process.env.BASE_API_KEY || '').trim();
  return k ? createHmac('sha256', k).update('base-webhook').digest('hex') : '';
};
const URL_AVISO = 'https://bidprobrasil.com.br/api/base-webhook';
const EVENTOS = ['INVOICE_NFE_AUTHORIZED', 'INVOICE_NFE_ERROR', 'INVOICE_NFE_CANCELED', 'INVOICE_NFE_CANCELLATION_ERROR'];

/**
 * UMA nota no ambiente de teste da prefeitura, cancelada em seguida (dono, 29/12). Sem valor fiscal, com cliente fictício
 * e fora de `notas_fiscais`. Só roda com o WebISS em homologação. O pedido sai da configuração ANTES do envio: se a
 * rodada cair no meio, não emite outra.
 */
async function notaDeTeste(cfg) {
  const w = cfgWebiss(cfg), p = cfg.teste_homologacao;
  if (cfg.emissor_servico !== 'webiss' || w.ambiente !== 'homologacao') return { recusado: 'o WebISS não está em homologação' };
  const { error } = await supabase.from('app_config').update({ value: JSON.stringify({ ...cfg, teste_homologacao: undefined }) }).eq('key', 'nf_emissao').select('key').single();
  if (error) return { falhou: `reservar o teste: ${error.message}`.slice(0, 300) };
  const r = {};
  try {
    const cert = await certificado();
    await pausa();
    const nf = await webiss.gerar(w, cert, { numero: p.rps, serie: 'T', data: hojeBR(), valor: 10, descricao: 'NOTA DE TESTE EM HOMOLOGACAO, SEM VALOR FISCAL', s: p.servico, codigoMunicipioTomador: w.codigo_municipio,
      tomador: { doc: '52998224725', nome: 'CLIENTE DE TESTE', logradouro: 'Rua de Teste', numero: '1', bairro: 'Centro', uf: 'BA', cep: '44001000', email: 'contato@bidprobrasil.com.br' } });
    if (!nf) return { falhou: 'a prefeitura respondeu sem o número da nota' };
    r.emitida = nf.numero;
    await pausa();
    await webiss.cancelar(w, cert, nf.numero);
    r.cancelada = true;
  } catch (e) { r.falhou = String(e.message).slice(0, 450); }
  return r;
}

/**
 * Conferência das duas contas, SEM emitir nada (roda com a emissão desligada quando `conferir: true`). Só leitura, mais
 * o cadastro do aviso no Base. Grava o resultado em sistema_heartbeat `nf_conferencia`: situação, nunca senha ou chave.
 */
async function conferirContas(cfg) {
  const passo = async (f) => { try { return await f(); } catch (e) { return { falhou: String(e.message).slice(0, 220) }; } };
  const r = { chave_base: !!(process.env.BASE_API_KEY || '').trim(), chave_asaas: !!(process.env.ASAAS_API_KEY || '').trim() };
  if (r.chave_base) {
    r.base_acesso = await passo(async () => { await base(cfg, '/customers?size=1'); return 'ok'; });
    if (r.base_acesso === 'ok') r.base_aviso = await passo(async () => {
      const l = await base(cfg, '/webhooks');
      if (!Array.isArray(l.data)) throw new Error('lista de avisos ilegível');
      if (l.data.some((w) => w.url === URL_AVISO)) return 'já cadastrado';
      await base(cfg, '/webhooks', { method: 'POST', body: { name: 'Notas do aplicativo', url: URL_AVISO, email: 'contato@bidprobrasil.com.br', enabled: true, interrupted: false, sendType: 'NON_SEQUENTIALLY', authToken: tokenWebhookBase(), events: EVENTOS } });
      return 'cadastrado agora';
    });
  }
  if (r.chave_asaas) {
    r.asaas_exigencias = await passo(async () => {
      const m = await asaas('/fiscalInfo/municipalOptions');
      return { acesso: m.authenticationType, cancela: m.supportsCancellation, regime_especial: m.usesSpecialTaxRegimes, item_lista: m.usesServiceListItem, ajuda_codigo: m.municipalServiceCodeHelp };
    });
    r.asaas_cadastro = await passo(async () => {
      const f = await asaas('/fiscalInfo');
      return { simples: f.simplesNacional, cnae: f.cnae, tem_inscricao_municipal: !!f.municipalInscription, regime_especial: f.specialTaxRegime, item_lista: f.serviceListItem, serie: f.rpsSerie, tem_certificado: !!f.certificateSent, tem_senha: !!f.passwordSent };
    });
    r.asaas_servicos = await passo(async () => {
      const v = await asaas('/fiscalInfo/services?limit=100');
      return { total: v.totalCount, lista: (v.data || []).map((x) => ({ id: x.id, nome: String(x.description || '').slice(0, 110), iss: x.issTax })) };
    });
  }
  if (cfg.emissor_servico === 'webiss') {
    r.webiss_certificado = await passo(async () => { const c = await lerCertificado(); return c ? `válido até ${c.valido_ate.slice(0, 10)}` : 'ainda não enviado'; });
    r.webiss_acesso = await passo(() => webiss.conferirAcesso(cfgWebiss(cfg)));
  }
  if (cfg.teste_homologacao) r.webiss_teste = await notaDeTeste(cfg);
  const { error } = await supabase.from('sistema_heartbeat').upsert({ chave: 'nf_conferencia', ultimo_em: agora(), detalhe: JSON.stringify(r) }, { onConflict: 'chave' });
  if (error) throw new Error(`gravar conferência: ${error.message}`);
  const { error: e2 } = await supabase.from('app_config').update({ value: JSON.stringify({ ...cfg, conferir: false, teste_homologacao: undefined }) }).eq('key', 'nf_emissao').select('key');
  if (e2) throw new Error(`fechar conferência: ${e2.message}`);
}

/** Uma rodada. Nunca lança: a conciliação de assinaturas não pode cair por causa de nota. */
export async function processarNotas() {
  try {
    const cfg = await lerConfigNF();
    if (cfg?.conferir) await conferirContas(cfg);
    if (!cfg?.ativo) return { ativo: false };
    const falta = faltaParaLigar(cfg);
    for (const k of cfg.emissor_servico === 'webiss' ? ['BASE_API_KEY'] : ['ASAAS_API_KEY', 'BASE_API_KEY']) if (!(process.env[k] || '').trim()) falta.push(k);
    if (falta.length) { alertarErro({ rota: 'notas-fiscais', erro: `Emissão ligada sem: ${falta.join(', ')}` }); return { ativo: true, falta }; }

    const novas = await enfileirar(cfg);
    await tratarEstornos();
    await cancelarWebiss(cfg).catch((e) => alertarErro({ rota: 'notas-fiscais', erro: `cancelamentos parados: ${e.message}` }));
    // Rodada que caiu no meio: volta à fila (cada passo confere o que já existe antes de emitir).
    const presa = await supabase.from('notas_fiscais').update({ status: 'pendente', updated_at: agora() })
      .eq('status', 'enviando').lt('updated_at', new Date(Date.now() - 30 * 60000).toISOString()).select('id');
    if (presa.error) throw new Error(`notas presas: ${presa.error.message}`);
    await acompanhar(cfg);
    const { data: fila, error } = await supabase.from('notas_fiscais').select('*').in('status', ['pendente', 'aguardando_dados'])
      .order('updated_at', { ascending: true }).limit(LOTE);
    if (error) throw new Error(`fila: ${error.message}`);
    const resultado = {};
    for (const n of fila) { const r = await emitirUma(cfg, n); resultado[r] = (resultado[r] || 0) + 1; }
    return { ativo: true, novas, resultado };
  } catch (e) {
    alertarErro({ rota: 'notas-fiscais', erro: e.message });
    return { erro: e.message };
  }
}
