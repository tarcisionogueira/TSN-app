/**
 * /api/livro-vendas?competencia=AAAA-MM — LIVRO DE VENDAS do mês, para a HOLDING (22/12, dono + arena).
 *
 * Desde 2026-11 a conciliação, a DRE e a contabilidade são da holding (regra
 * `financeiro.conciliacao_e_contabilidade_na_holding`). A holding já importa o extrato do BidPro (financeiro-extrato);
 * o que faltava era o que SÓ o BidPro sabe: o que foi vendido em cada recebimento, a divisão serviço × publicação
 * (livro/revista) e as notas fiscais que saíram para cada venda. Ela casa venda e lançamento pela `chave_holding`.
 *
 * Quem lê: a holding (Bearer HOLDING_API_TOKEN, só leitura), o cron (CRON_SECRET) e o admin logado.
 * Regras de leitura: qualquer consulta que falhe vira 502 com o motivo — nunca "mês sem vendas". Conta de teste
 * (`app_config.contas_teste`) fica de fora. `resumo.vendas` = tamanho de `vendas`, para a holding provar que a lista
 * veio inteira (o mesmo contrato do extrato).
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { supabase } from './_webhook-core.js';
import { getUser, getUserRoleById, isCronAuthorized } from './_auth.js';
import { ehHoldingAutorizada } from './_holding-token.js';
import { checkRateLimit } from './_rate-limit.js';
import { lerConfigNF, lerContasTeste } from './_notas-fiscais.js';
import { intervaloDoMes, montarLivro } from './_livro-vendas.js';

const PAGINA = 1000;
const ASAAS_URL = process.env.ASAAS_ENV === 'sandbox' ? 'https://api-sandbox.asaas.com/v3' : 'https://api.asaas.com/v3';

async function asaasGet(path) {
  const chave = (process.env.ASAAS_API_KEY || '').trim();
  if (!chave) throw new Error('ASAAS_API_KEY ausente');
  const r = await fetch(`${ASAAS_URL}${path}`, { headers: { access_token: chave, 'User-Agent': 'BidPro' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Asaas ${path.split('?')[0]} HTTP ${r.status}`);
  return r.json();
}

/** Parcelamento de uma compra no Asaas (cartão em N vezes). À vista → null. Falha de leitura lança. */
async function parcelamentoAsaas(paymentId) {
  const id = String(paymentId);
  const instId = id.startsWith('inst:') ? id.slice(5) : (await asaasGet(`/payments/${encodeURIComponent(id)}`)).installment;
  if (!instId) return null;
  const inst = await asaasGet(`/payments?installment=${encodeURIComponent(instId)}&limit=100`);
  if (!Array.isArray(inst?.data) || !inst.data.length) throw new Error(`parcelas do parcelamento ${instId} não vieram`);
  if (inst.hasMore) throw new Error(`parcelamento ${instId} com mais de 100 parcelas`);
  const parcelas = inst.data.map((x) => ({
    id: String(x.id), valor: Number(x.value), liquido: x.netValue == null ? null : Number(x.netValue),
    vencimento: x.dueDate || null, situacao: x.status || null, credito_em: x.creditDate || x.estimatedCreditDate || null,
  })).sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento)));
  return { id: String(instId), parcelas };
}

/** Lê todas as páginas de uma consulta. Erro em qualquer página lança: meia lista não é lista. */
async function lerTodas(nome, montar) {
  const todas = [];
  for (let de = 0; ; de += PAGINA) {
    const { data, error } = await montar().range(de, de + PAGINA - 1);
    if (error) throw new Error(`${nome}: ${error.message}`);
    todas.push(...data);
    if (data.length < PAGINA) return todas;
  }
}

function competenciaPadrao() {
  // mês anterior, no horário de Brasília
  const [a, m] = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).split('-').map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') { res.status(405).json({ error: 'Método não permitido' }); return; }
  res.setHeader('Cache-Control', 'no-store');

  const ehCron = isCronAuthorized(req);
  const ehHolding = !ehCron && ehHoldingAutorizada(req);
  if (!ehCron && !ehHolding) {
    const user = await getUser(req);
    if (!user?.id) { res.status(401).json({ error: 'Não autenticado' }); return; }
    if ((await getUserRoleById(user.id)) !== 'admin') { res.status(403).json({ error: 'Acesso restrito a administradores' }); return; }
  }
  const rl = await checkRateLimit(ehHolding ? 'livro-vendas:holding' : 'livro-vendas', 30, 5 * 60_000);
  if (!rl.ok) { res.status(429).json({ error: 'Muitas consultas. Aguarde alguns minutos.' }); return; }

  const competencia = new URL(req.url, 'http://localhost').searchParams.get('competencia') || competenciaPadrao();
  const per = intervaloDoMes(competencia);
  if (!per) { res.status(400).json({ error: 'competência inválida (use AAAA-MM)' }); return; }

  try {
    const [cfg, contasTeste, compras, mpsBrutos, avulsas] = await Promise.all([
      lerConfigNF(),
      lerContasTeste(),
      lerTodas('compras', () => supabase.from('compras_produtos')
        .select('id,user_id,produto_tipo,produto_id,valor,valor_liquido,status,pago_em,gateway,gateway_payment_id,itens_extras')
        .gt('valor', 0).neq('gateway', 'manual').gte('pago_em', per.desde).lt('pago_em', per.ate).order('pago_em')),
      lerTodas('mensalidades e avulsos do Mercado Pago', () => supabase.from('mp_pagamentos')
        .select('mp_payment_id,user_id,plano_key,valor,status,origem,criado_em,aprovado_em:dados_mp->>date_approved,descricao:dados_mp->>description,tipo:dados_mp->metadata->>tipo,compra_id:dados_mp->metadata->>compra_id,cobranca_id:dados_mp->metadata->>cobranca_id')
        .gt('valor', 0).gte('criado_em', per.desde).lt('criado_em', per.ate).order('criado_em')),
      lerTodas('cobranças avulsas', () => supabase.from('cobrancas_avulsas')
        .select('id,descricao,valor,destinatario_nome,status,pago_em,gateway_payment_id,produto_key')
        .eq('status', 'paga').gte('pago_em', per.desde).lt('pago_em', per.ate).order('pago_em')),
    ]);
    const mps = mpsBrutos.filter((m) => m.origem !== 'terceiro');   // conta pessoal/outros recebimentos: não é venda nossa

    // Notas das vendas acima + as assinaturas do Asaas do mês (que só existem na fila de notas).
    const ids = { compra: compras.map((c) => String(c.id)), mp: mps.map((m) => String(m.mp_payment_id)), avulsa: avulsas.map((a) => String(a.id)) };
    const COLS = 'origem,origem_id,user_id,chave,tipo,valor,status,numero,emitida_em,emissor,ambiente,pdf_url,created_at';
    const lotes = await Promise.all([
      ...Object.entries(ids).filter(([, l]) => l.length).map(([origem, l]) =>
        lerTodas(`notas (${origem})`, () => supabase.from('notas_fiscais').select(COLS).eq('origem', origem).in('origem_id', l).order('created_at'))),
      lerTodas('notas (asaas)', () => supabase.from('notas_fiscais').select(COLS).eq('origem', 'asaas')
        .gte('created_at', per.desde).lt('created_at', per.ate).order('created_at')),
    ]);
    const notas = lotes.flat();

    const uids = [...new Set([...compras, ...mps, ...notas].map((x) => x.user_id).filter(Boolean))];
    const nomes = {};
    if (uids.length) {
      const pessoas = await lerTodas('nomes dos clientes', () => supabase.from('perfis').select('id,nome').in('id', uids).order('id'));
      for (const p of pessoas) nomes[p.id] = p.nome || null;
    }

    // Banco de cada cobrança avulsa: o pagamento do MP que a quitou (pode ser de outro mês — ver _livro-vendas.js).
    const pagamentoDaAvulsa = {};
    const gpids = [...new Set(avulsas.map((a) => a.gateway_payment_id).filter(Boolean).map(String))];
    if (gpids.length) {
      const pg = await lerTodas('pagamentos das cobranças avulsas', () => supabase.from('mp_pagamentos').select('mp_payment_id,valor').in('mp_payment_id', gpids).order('mp_payment_id'));
      for (const p of pg) pagamentoDaAvulsa[String(p.mp_payment_id)] = { banco: 'Mercado Pago', valor: p.valor };
    }

    // Cartão parcelado no Asaas: cada parcela entra no extrato com id próprio (ver comParcelamento em _livro-vendas.js).
    const parcelamentosAsaas = {};
    for (const c of compras.filter((x) => x.gateway === 'asaas' && x.gateway_payment_id && !contasTeste.has(x.user_id))) {
      const p = await parcelamentoAsaas(c.gateway_payment_id);
      if (p) parcelamentosAsaas[String(c.gateway_payment_id)] = p;
    }

    const livro = montarLivro({ competencia, cfg, compras, mps, avulsas, notas, nomes, contasTeste, pagamentoDaAvulsa, parcelamentosAsaas });
    const avisos = [
      'Assinaturas pagas pelo Asaas só aparecem a partir de quando a fila de notas as registrou; o extrato do Asaas é a referência para elas.',
      'Cobrança avulsa entra no mês em que foi dada como paga; o pagamento no gateway pode ser de outro mês (valor_no_gateway). Sem banco = paga fora do Mercado Pago (Pix/boleto): case pelo id_extrato.',
    ];
    if (!cfg) avisos.unshift('Configuração de notas ausente: a divisão serviço × publicação não foi calculada.');
    res.status(200).json({ ok: true, ...livro, periodo: per, gerado_em: new Date().toISOString(), avisos });
  } catch (e) {
    console.error('[livro-vendas]', e?.message);
    res.status(502).json({ ok: false, error: `Não consegui montar o livro de vendas: ${e?.message}` });
  }
}
