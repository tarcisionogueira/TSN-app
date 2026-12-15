/**
 * POST /api/ativar-pro-anual   { paymentId, plano?: 'top2' | 'veiculos' | 'combo' }
 * 21/10 (dono): "PIX à vista pode ser para qualquer plano no anual" e "no anual pode parcelar" — vale para
 * Pro, Veículos e Combo, por PIX ou cartão parcelado (o pagamento único de 12 meses do mp-checkout). O plano
 * pedido só decide QUAL preço anual conferir: pagar o de Veículos e pedir o Combo falha na trava de valor.
 * Ativa o plano ANUAL a partir de um pagamento à vista (pagamento ÚNICO de 12 meses,
 * sem recorrência — PIX não debita sozinho). Chamado pelo frontend quando o PIX-anuidade
 * é confirmado.
 *
 * SEGURANÇA (dinheiro/acesso — "pagamento único que libera plano" é onde um bug vira Pro
 * grátis): a ativação NUNCA confia no cliente. Confere no Mercado Pago que o pagamento:
 *   1) está APROVADO,
 *   2) é do PRÓPRIO usuário autenticado (metadata.user_id),
 *   3) tem propósito 'plano_anual' (setado no mp-checkout),
 *   4) tem VALOR = preço anual vindo do SERVIDOR (planos_config), não do cliente.
 * Idempotente por paymentId (um pagamento ativa uma vez). Sem preapproval → o loop
 * ANUAL VENCIDO do reconciliar-cron rebaixa quando plano_vencimento passa (sem mandato ativo).
 */
import { getUser, getUserRoleById } from './_auth.js';
import { checkRateLimit, getIP } from './_rate-limit.js';
import { ativarPlanoDireto, eventoJaProcessado, removerEventoProcessado, registrarLiberacaoPagamento } from './_webhook-core.js';
import { auditLog } from './_audit.js';
import { cancelarOutrasRecorrencias } from './_recorrencia-unica.js';
import { pedidoRepetido, CORPO_REPETIDO } from './_pedido-unico.js';
import { valorConfereComPreco } from './_gateway-taxas.js';

const MP_BASE = 'https://api.mercadopago.com';
const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_SVC = process.env.SUPABASE_SERVICE_KEY;

export default async function handler(req, res) {
  if (await pedidoRepetido(req, 'ativar-pro-anual')) { res.status(409).json(CORPO_REPETIDO); return; } // comando repetido pela rede/navegador (30/10)
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  const ip = getIP(req);
  const rl = await checkRateLimit(`ativar-pro-anual:${ip}`, 10, 60_000);
  if (!rl.ok) return res.status(429).json({ error: 'Muitas tentativas. Aguarde.' });

  const user = await getUser(req);
  if (!user) return res.status(401).json({ error: 'Não autorizado' });

  const ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;
  if (!ACCESS_TOKEN) return res.status(500).json({ error: 'Pagamento não configurado' });

  const { paymentId } = req.body || {};
  if (!paymentId) return res.status(400).json({ error: 'paymentId obrigatório' });
  const planoPedido = ['top2', 'veiculos', 'combo'].includes(req.body?.plano) ? req.body.plano : 'top2';

  // 1) Fonte da verdade: consulta o pagamento no MP com o NOSSO token (nunca o corpo do cliente).
  let pg;
  try {
    const r = await fetch(`${MP_BASE}/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: `Bearer ${ACCESS_TOKEN}` },
    });
    if (!r.ok) return res.status(502).json({ error: 'Não foi possível consultar o pagamento no MP' });
    pg = await r.json();
  } catch {
    return res.status(502).json({ error: 'Falha ao consultar o pagamento' });
  }

  // 2) Verificações OBRIGATÓRIAS.
  // SÓ `approved` É DINHEIRO (16/08). `authorized` num pagamento avulso é valor
  // AUTORIZADO E NÃO CAPTURADO (`captured: false`, `status_detail: 'pending_capture'`,
  // `net_received_amount: 0`) — reserva no cartão, que pode nunca virar caixa. Aceitá-lo
  // aqui liberava o Pro ANUAL, o produto de ticket mais alto deste fluxo, sem recebimento.
  // Mesma família do mandato `authorized` que liberava a assinatura mensal.
  if (pg.status !== 'approved') {
    return res.status(409).json({ error: 'pagamento_nao_aprovado', status: pg.status });
  }
  if (String(pg.metadata?.user_id || '') !== String(user.id)) {
    return res.status(403).json({ error: 'pagamento_de_outro_usuario' });
  }
  if (String(pg.metadata?.proposito || '') !== 'plano_anual') {
    return res.status(409).json({ error: 'proposito_invalido' });
  }
  // O plano PAGO mora no pagamento desde 21/10 (mp-checkout grava metadata.plano). Pedir outro plano com ele é
  // tentativa de trocar o que foi pago; pagamento antigo sem o campo segue pelo pedido (só existia o Pro anual).
  const planoPago = pg.metadata?.plano ? String(pg.metadata.plano) : null;
  if (planoPago && planoPago !== planoPedido) return res.status(409).json({ error: 'plano_divergente' });
  const plano = planoPago || planoPedido;

  // Preço anual VEM DO SERVIDOR — trava contra "paga R$1 e vira Pro".
  // Sem preço do banco para Veículos/Combo não há fallback seguro: recusa (fail-closed) em vez de adivinhar.
  // Sem reserva fixa (21/10): a antiga (449,90) era o preço de antes de 01/10 e aceitaria metade do valor.
  let precoAnual = null;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/planos_config?plano_key=eq.${plano}&select=preco_anual`, {
      headers: { apikey: SB_SVC, Authorization: `Bearer ${SB_SVC}` },
    });
    const [row] = r.ok ? await r.json().catch(() => []) : [];
    if (row?.preco_anual) precoAnual = Number(row.preco_anual);
  } catch (e) { console.warn('[ativar-pro-anual] preço anual ilegível:', e?.message || e); }
  if (!(precoAnual > 0)) return res.status(503).json({ error: 'preco_anual_indisponivel' });
  const valor = Number(pg.transaction_amount) || 0;
  // 07/11 (dono): no anual parcelado o BidPro absorve os juros — o MP recebe preço ÷ (1 + juros) e o cliente paga o
  // preço. valorConfereComPreco aceita as duas formas (ver api/_gateway-taxas.js).
  if (!valorConfereComPreco(pg, precoAnual)) {
    return res.status(409).json({ error: 'valor_incompativel', esperado: precoAnual, recebido: valor });
  }
  // BASE DA COMISSÃO = valor líquido recebido, não o bruto (15/09, pedido do dono).
  const valorLiquido = Number(pg.transaction_details?.net_received_amount) > 0
    ? Number(pg.transaction_details.net_received_amount) : null; // ausente: baseComissao desconta a tarifa
  if (pg.money_release_date) await registrarLiberacaoPagamento({ gatewayPaymentId: String(paymentId), liberarEm: pg.money_release_date, gateway: 'mercadopago' });

  // 3) Idempotência: um pagamento ativa UMA vez.
  const evento = 'pix_plano_anual';
  if (await eventoJaProcessado({ gateway: 'mercadopago', gatewayPaymentId: String(paymentId), evento })) {
    return res.status(200).json({ ok: true, jaAtivado: true });
  }

  // 4) Ativa o Pro ANUAL (role top2 base + plano_ciclo='anual' + plano_vencimento +12m; sem mandato).
  try {
    const result = await ativarPlanoDireto({
      userId: user.id,
      planoKey: `${plano}_anual`,
      gateway: 'mercadopago',
      cobranca: { gatewayPaymentId: String(paymentId), valor, valorLiquido },
    });
    await auditLog({ acao: 'ativar_pro_anual_pix', user_id: user.id, ip, detalhes: { payment_id: paymentId, valor, plano }, sucesso: true });
    // Recorrência da MESMA trilha deixa de cobrar (Pro mensal → Combo anual, Veículos mensal → Veículos anual).
    // Nunca derruba a ativação: falha é alertada lá dentro. Pro anual NÃO limpa a trilha principal de quem tem
    // assessoria/clube: o parcelamento deles também é recorrência "principal" e não pode ser cancelado.
    const roleAtual = plano === 'top2' ? await getUserRoleById(user.id).catch(() => null) : null;
    if (!/^(assessorado|clube)/.test(roleAtual || '')) await cancelarOutrasRecorrencias({ userId: user.id, email: user.email, manterPagamentoId: String(paymentId), manterCriadaEm: pg.date_created || null, manterPlano: `${plano}_anual`, origem: 'anual-a-vista' }).catch((e) => console.error('[ativar-pro-anual] recorrência antiga:', e?.message || e));
    return res.status(200).json({ ok: true, ...result });
  } catch (e) {
    // Efeito falhou depois da marca de idempotência → desmarca p/ o cliente reexecutar.
    await removerEventoProcessado({ gateway: 'mercadopago', gatewayPaymentId: String(paymentId), evento });
    return res.status(500).json({ error: 'falha_ativacao', detalhe: String(e?.message || e).slice(0, 200) });
  }
}
