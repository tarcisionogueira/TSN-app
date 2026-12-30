/**
 * Mercado Pago — Checkout Transparente
 * Cria preferência de pagamento (cartão, PIX, boleto)
 * Dinheiro fica na conta MP da TSN; profissionais sacam sob demanda.
 *
 * Env vars:
 *   MP_ACCESS_TOKEN  — access_token da conta MP da plataforma (produção)
 *   MP_PUBLIC_KEY    — public_key (usada no frontend para tokenizar cartão)
 */
import { honorarioComTaxa, gatewayDoBoleto, TETO_BOLETO_MP, cartaoCursoParcelado } from '../src/utils/taxaHonorario.js';
import { valorAEnviar, POLITICA_PARCELAMENTO } from '../src/utils/parcelamento.js';
import { jurosDoPagamentoMp, bandeiraDoBinMp } from './_gateway-taxas.js';
import { getUser } from './_auth.js';
import { checkRateLimit, getIP, rateLimitedResponse } from './_rate-limit.js';
import { auditLog, auditLogAte } from './_audit.js';
import { cpfDoRegistro, validarCPF, validarDocumento } from './_cpf.js';
import { mpSdk } from './_mp-sdk.js';
import { urlWebhookMp } from './_mp-webhook-url.js';
import { DIAS_BOLETO, vencimentoBoleto } from './_boleto-vencimento.js';
import { pedidoRepetido, CORPO_REPETIDO } from './_pedido-unico.js';
import { alertarErro } from './_error-alert.js';

// 30 s explícitos (24/09): o SDK do MP pode fazer 1 nova tentativa (12 s cada) — a função não pode
// morrer no meio de uma cobrança.
export const config = { maxDuration: 30 };

const MP_BASE = 'https://api.mercadopago.com';

// ─── Cartão salvo (produto_bonus) ───────────────────────────────────────────────
// Padrão documentado do MP para "cartão em arquivo": cria/acha o Customer, salva o
// cartão nele (consome o token único do formulário) e gera um TOKEN NOVO a partir do
// cartão salvo — é esse token novo que cobra agora, e o mesmo mecanismo
// (`POST /v1/card_tokens` com card_id+customer_id) que o cron de conversão usa um mês
// depois. Cobrar já pelo caminho "cartão salvo" na primeira compra prova o mecanismo
// de recobrança em produção, em vez de descobrir só na renovação que ele não funciona.
async function mpAcharOuCriarCustomer(accessToken, email) {
  const busca = await fetch(`${MP_BASE}/v1/customers/search?email=${encodeURIComponent(email)}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (busca.ok) {
    const d = await busca.json().catch(() => null);
    const achado = d?.results?.[0]?.id;
    if (achado) return String(achado);
  }
  const cria = await fetch(`${MP_BASE}/v1/customers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const d = await cria.json().catch(() => null);
  if (!cria.ok || !d?.id) throw new Error(d?.message || `customer_falhou_${cria.status}`);
  return String(d.id);
}
async function mpSalvarCartao(accessToken, customerId, token) {
  const r = await fetch(`${MP_BASE}/v1/customers/${customerId}/cards`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.id) throw new Error(d?.message || `card_falhou_${r.status}`);
  return String(d.id);
}
async function mpTokenDoCartaoSalvo(accessToken, cardId, customerId) {
  const r = await fetch(`${MP_BASE}/v1/card_tokens`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ card_id: cardId, customer_id: customerId }),
  });
  const d = await r.json().catch(() => null);
  if (!r.ok || !d?.id) throw new Error(d?.message || `card_token_falhou_${r.status}`);
  return String(d.id);
}

export default async function handler(req, res) {
  if (await pedidoRepetido(req, 'mp-checkout')) { res.status(409).json(CORPO_REPETIDO); return; } // comando repetido pela rede/navegador (30/10)
  if (req.method !== 'POST') return res.status(405).end();

  const ip = getIP(req);
  const rl = await checkRateLimit(`mp-checkout:${ip}`, 10, 60_000);
  if (!rl.ok) return res.status(429).json({ error: 'Muitas tentativas. Aguarde.' });

  // honorario_exito é a ÚNICA cobrança que dispensa login (18/09, pedido do dono): o
  // arrematante pode repassar o link a outra pessoa pagar em seu nome (raro, mas acontece)
  // — mesma lógica de acesso do antigo link hospedado do MP. O `arrematacao_id` (uuid
  // imprevisível, conhecido só por quem recebeu o link) faz o papel de credencial; todo o
  // resto do endpoint (preço, dono da cobrança, ativação do plano) continua vindo do banco,
  // nunca do que o requisitante alega — ver o bloco HONORÁRIOS DE ÊXITO logo abaixo.
  const propositoBruto = String(req.body?.proposito || '');
  // cobranca_avulsa (17/09) segue o mesmo raciocínio do honorário: o link pode ser pago
  // por quem não tem conta no sistema (ex.: cliente de honorário de êxito quitando o saldo
  // no cartão) — o uuid imprevisível da cobrança já é a credencial.
  // produto_rapido (13/12): reserva do cartão no checkout rápido. O Asaas recusou o cartão; a MESMA compra pendente
  // é cobrada aqui, sem login (quem paga pelo link de campanha não tem senha). O id da compra é a credencial.
  const honorarioSemLogin = propositoBruto === 'honorario_exito' || propositoBruto === 'cobranca_avulsa' || propositoBruto === 'produto_rapido';

  let user = await getUser(req);
  if (!user && !honorarioSemLogin) return res.status(401).json({ error: 'Não autorizado' });

  const ACCESS_TOKEN = process.env.MP_ACCESS_TOKEN;
  if (!ACCESS_TOKEN) return res.status(500).json({ error: 'Pagamento não configurado' });

  let { valor, descricao, email, metodoPagamento, dadosCartao } = req.body;
  if (!valor || !descricao || !email) {
    return res.status(400).json({ error: 'valor, descricao e email são obrigatórios' });
  }
  // Propósito do pagamento avulso (allowlist). Marca a INTENÇÃO no metadata para que o
  // confirmador correto o aceite — sem isso, /api/creditos-recarga aceitava QUALQUER
  // pagamento 'servico' do usuário (assessoria, etc.) como recarga (bug bounty #1).
  // 'plano_anual' marca o PIX-anuidade do Investidor Pro (ativação verificada em
  // /api/ativar-pro-anual). O metadata.tipo continua 'servico' (o webhook NUNCA eleva
  // plano por pagamento único — a ativação é feita à parte, conferindo valor+dono+aprovação).
  // 'produto_bonus' (12/09): ebook/curso com `requer_cartao_bonus` — cartão salvo na compra
  // pra renovar sozinho quando o bônus (concede_plano) vencer. Ver bloco abaixo e
  // api/ativar-assinatura-bonus-cron.js.
  const PROPOSITOS = new Set(['servico', 'recarga', 'plano_anual', 'assessoria', 'produto_bonus', 'honorario_exito', 'cobranca_avulsa', 'produto_rapido']);
  const proposito = PROPOSITOS.has(String(req.body?.proposito)) ? String(req.body.proposito) : 'servico';

  // PRODUTO_RAPIDO — cartão recusado no Asaas cai no Mercado Pago na mesma tela (13/12, dono). Cobra a compra
  // pendente que o Asaas não conseguiu cobrar, pelo MESMO total e nas MESMAS parcelas que a pessoa viu
  // (o BidPro absorve os juros do MP: envia total ÷ (1 + juros deste cartão), como no "sem juros").
  // Preço, parcelas e dono vêm do banco; o corpo só diz QUAL compra e o token do cartão.
  let produtoBonusCtx = null, rapidoCtx = null;
  if (proposito === 'produto_rapido') {
    const cid = String(req.body?.compra_id || '');
    if (!/^[0-9a-f-]{36}$/i.test(cid)) return res.status(400).json({ error: 'Compra inválida.' });
    if (metodoPagamento !== 'credit_card' || !dadosCartao?.token) return res.status(400).json({ error: 'Informe o cartão.' });
    const rlc = await checkRateLimit(`mp-rapido:${ip}`, 8, 3600_000);
    if (!rlc.ok) return res.status(429).json({ error: 'Muitas tentativas de cartão. Aguarde um pouco e tente de novo.' });
    const SB_URL = process.env.VITE_SUPABASE_URL, SB_KEY = process.env.SUPABASE_SERVICE_KEY;
    const hSb = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` };
    const cr = await fetch(`${SB_URL}/rest/v1/compras_produtos?id=eq.${cid}&select=id,user_id,status,produto_tipo,produto_id,valor`, { headers: hSb });
    if (!cr.ok) return res.status(503).json({ error: 'Não consegui conferir a compra agora. Tente em instantes.' });
    const [compra] = await cr.json();
    if (!compra) return res.status(404).json({ error: 'Compra não encontrada.' });
    if (compra.status === 'ativo') return res.status(200).json({ ok: true, jaTem: true, status: 'approved' });
    if (compra.status !== 'pendente') return res.status(409).json({ error: 'Esta compra não está mais aberta. Recarregue a página.' });
    // Uma sessão logada de OUTRA pessoa não paga a compra de alguém (sem sessão, o id da compra basta).
    if (user && user.id !== compra.user_id) return res.status(403).json({ error: 'Esta compra não pertence a esta conta.' });
    const ur = await fetch(`${SB_URL}/auth/v1/admin/users/${compra.user_id}`, { headers: hSb });
    const dono = ur.ok ? await ur.json().catch(() => null) : null;
    if (!dono?.email) return res.status(503).json({ error: 'Não consegui conferir a compra agora. Tente em instantes.' });
    let maxP = 1, pct = 0;
    if (compra.produto_tipo === 'curso') {
      const pr = await fetch(`${SB_URL}/rest/v1/cursos_admin?id=eq.${compra.produto_id}&select=titulo,cartao_parcelas,cartao_acrescimo_pct`, { headers: hSb });
      if (!pr.ok) return res.status(503).json({ error: 'Não consegui conferir a compra agora. Tente em instantes.' });
      const [cfg] = await pr.json();
      maxP = Math.max(1, Number(cfg?.cartao_parcelas) || 1);
      pct = Number(cfg?.cartao_acrescimo_pct) || 0;
      descricao = String(cfg?.titulo || descricao).slice(0, 250);
    }
    // 18/12: as parcelas são as que a pessoa escolheu no Asaas (1..cartao_parcelas). Mesma regra única do Asaas.
    const pedidas = Math.floor(Number(dadosCartao?.parcelas) || 1);
    if (!(pedidas >= 1 && pedidas <= maxP)) return res.status(400).json({ error: 'Parcelamento diferente do combinado. Recarregue a página.' });
    const n = pedidas;
    valor = cartaoCursoParcelado(compra.valor, n, maxP, pct).total;
    email = dono.email;
    user = { id: compra.user_id, email: dono.email };
    rapidoCtx = { compraId: cid, parcelas: n };
    produtoBonusCtx = { compraId: cid, produtoTipo: compra.produto_tipo, produtoId: compra.produto_id };
  }

  // PRODUTO_BONUS — ebook/curso com `requer_cartao_bonus`: preço promocional + concede_plano
  // temporário + cartão salvo para tentar virar assinatura real quando o bônus vencer (12/09,
  // ver supabase/migrations/produto_bonus_assinatura_com_cartao.sql). MESMO cuidado do bloco de
  // assessoria logo abaixo: preço/elegibilidade vêm SEMPRE do servidor
  // (`comprar_produto_iniciar`, a mesma RPC de criarPreferenciaProduto em api/mp.js), nunca do
  // body — sobrescreve `valor`/`descricao` ANTES do corte de valor mínimo logo adiante.
  if (proposito === 'produto_bonus') {
    const { produto_tipo, produto_id, ref, oferta, canal } = req.body || {};
    if (!['ebook', 'curso'].includes(produto_tipo) || !produto_id) {
      return res.status(400).json({ error: 'produto_tipo e produto_id são obrigatórios' });
    }
    const SB_URL = process.env.VITE_SUPABASE_URL, SB_KEY = process.env.SUPABASE_SERVICE_KEY;
    try {
      const r = await fetch(`${SB_URL}/rest/v1/rpc/comprar_produto_iniciar`, {
        method: 'POST',
        headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_user_id: user.id, p_produto_tipo: produto_tipo, p_produto_id: produto_id, p_ref: ref || null, p_extras: [...(oferta ? [{ oferta_campanha: String(oferta).slice(0, 40) }] : []), ...(canal ? [{ canal: String(canal).slice(0, 40) }] : [])] }),
        signal: AbortSignal.timeout(10000),
      });
      const ini = r.ok ? await r.json() : null;
      if (!ini?.ok) {
        const motivo = ini?.erro || 'nao_iniciado';
        return res.status(409).json({
          error: motivo === 'plano_ja_superior'
            ? 'Esta oferta não está disponível para quem já é Investidor Pro ou cliente da Assessoria.'
            : motivo === 'gratuito' ? 'Este produto é gratuito para você.'
            : 'Não foi possível iniciar a compra.',
          motivo,
        });
      }
      if (ini.ja_tem) return res.status(200).json({ ok: true, jaTem: true });
      produtoBonusCtx = { compraId: ini.compra_id, produtoTipo: produto_tipo, produtoId: produto_id };
      // Preço/título SEMPRE do servidor a partir daqui — nunca do que o body mandou.
      valor = ini.valor;
      descricao = String(ini.titulo || descricao).slice(0, 250);
    } catch (e) {
      console.error('[mp-checkout] produto_bonus: iniciar falhou', e?.message || e);
      return res.status(503).json({ error: 'Não consegui validar a compra agora. Tente em instantes.' });
    }
  }

  // HONORÁRIOS DE ÊXITO (16/09, sem login desde 18/09) — checkout Transparente com a cara
  // do BidPro (src/pages/PagarHonorario.jsx), não um link hospedado do MP. Preço SEMPRE do
  // servidor (arrematacoes.honorarios_valor), nunca do body — mesmo cuidado do produto_bonus
  // acima. A identidade de quem PAGA não importa (pode ser o arrematante ou alguém a quem ele
  // repassou o link) — o que a IDOR precisa proteger é o DONO da cobrança, que vem sempre do
  // banco (arr.arrematante_id), nunca do requisitante. Só bloqueia por dono divergente quando
  // HÁ sessão logada e ela não bate (ex.: outro cliente logado tentando pagar por engano/má-fé
  // a arrematação de terceiro) — requisição sem sessão nenhuma segue, pois a posse do link
  // (uuid imprevisível) já é a credencial neste fluxo.
  let honorarioCtx = null;
  if (proposito === 'honorario_exito') {
    const { arrematacao_id } = req.body || {};
    if (!arrematacao_id) return res.status(400).json({ error: 'arrematacao_id obrigatório' });
    // Pix saiu dos honorários (30/09, decisão do dono). Cartão aqui; boleto aqui ATÉ o teto do MP
    // (07/10, decisão do dono: mesmo custo, e o MP credita mais rápido que o Asaas) — acima, Asaas.
    // 07/11 (dono): Pix VOLTA aos honorários — à vista (Pix, boleto ou cartão 1×) sem juros; 2–12× com juros ao cliente.
    const ehBoleto = metodoPagamento === 'bolbradesco';
    const ehPixHon = metodoPagamento === 'pix';
    if (metodoPagamento !== 'credit_card' && !ehBoleto && !ehPixHon) return res.status(400).json({ error: 'Honorários: pague por Pix, boleto ou cartão de crédito.' });
    if (metodoPagamento === 'credit_card' && Math.floor(Number(dadosCartao?.parcelas) || 1) > POLITICA_PARCELAMENTO.honorario_exito.parcelas_max) return res.status(400).json({ error: 'Honorários: até 12× no cartão.' });
    const SB_URL = process.env.VITE_SUPABASE_URL, SB_KEY = process.env.SUPABASE_SERVICE_KEY;
    try {
      const r = await fetch(`${SB_URL}/rest/v1/arrematacoes?id=eq.${encodeURIComponent(arrematacao_id)}&select=id,arrematante_id,honorarios_valor,honorarios_status,dados_nf`, {
        headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(10000),
      });
      const [arr] = r.ok ? await r.json().catch(() => []) : [];
      if (!arr) return res.status(404).json({ error: 'Arrematação não encontrada.' });
      if (user && arr.arrematante_id !== user.id) return res.status(403).json({ error: 'Esta cobrança não pertence a este usuário.' });
      if (['pago', 'distribuido'].includes(arr.honorarios_status)) return res.status(409).json({ error: 'Os honorários desta arrematação já foram pagos.' });
      const total = Number(arr.honorarios_valor) || 0;
      if (total <= 0) return res.status(400).json({ error: 'Honorários ainda não calculados para esta arrematação.' });
      // SALDO RESTANTE, não o valor cheio (17/09): o honorário pode já ter partes
      // confirmadas por fora (Pix externo, cheque — ver api/honorario-recebimento.js).
      // O link sempre cobra só o que falta; a soma de todas as partes é quem decide
      // 'pago' (trigger honorarios_recebimentos_fecha_se_completo no banco).
      const recR = await fetch(`${SB_URL}/rest/v1/honorarios_recebimentos?arrematacao_id=eq.${encodeURIComponent(arrematacao_id)}&status=eq.confirmado&select=valor`, {
        headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(10000),
      });
      const confirmados = recR.ok ? await recR.json().catch(() => []) : [];
      const jaRecebido = confirmados.reduce((s, x) => s + Number(x.valor || 0), 0);
      const saldo = Math.round((total - jaRecebido) * 100) / 100;
      if (saldo <= 0) return res.status(409).json({ error: 'Os honorários desta arrematação já foram cobertos por outros recebimentos.' });
      // PIX + CARTÃO COMBINADO (17/09): quem abre o link pode escolher pagar só uma PARTE
      // agora via Pix (`valor_pix_parcial`, só aceito com metodoPagamento='pix') — a
      // diferença cobrada depois pelo cartão é sempre recalculada NA HORA (o card volta a
      // pedir o saldo cheio de novo), então o valor aqui é o único ponto de confiança:
      // limitado ao saldo devido e com piso mínimo pra não virar spam de Pix de centavos.
      // TAXA DO CARTÃO REPASSADA (30/09, decisão do dono): cobra o saldo + a taxa do MP por cima
      // (src/utils/taxaHonorario.js, a MESMA conta que a tela mostra). A taxa vai no metadata
      // para o webhook descontar ao dar baixa — o honorário registrado é o líquido, nunca o total.
      // Boleto acima do teto do MP não é tentado aqui: a tela (mesma regra, gatewayDoBoleto) já manda
      // para o Asaas; 409 com `gateway` é a recusa explícita para quem chamar fora da tela.
      if (ehBoleto && gatewayDoBoleto(saldo) !== 'mp') return res.status(409).json({ error: 'Valor acima do teto do boleto do Mercado Pago — este boleto sai pelo Asaas.', gateway: 'asaas' });
      const cob = honorarioComTaxa(saldo, ehBoleto ? 'boleto_mp' : ehPixHon ? 'pix_mp' : 'cartao_mp');
      valor = cob.total;
      descricao = jaRecebido > 0 ? 'Honorários de êxito (saldo restante) — BidPro Brasil' : 'Honorários de êxito — BidPro Brasil';
      honorarioCtx = { arrematacaoId: arr.id, arrematanteId: arr.arrematante_id, taxa: cob.taxa, boleto: ehBoleto, nf: arr.dados_nf || null };
    } catch (e) {
      console.error('[mp-checkout] honorario_exito: gate falhou', e?.message || e);
      return res.status(503).json({ error: 'Não consegui validar esta cobrança agora. Tente em instantes.' });
    }
  }

  // COBRANÇA AVULSA (17/09) — link genérico pra motivo/valor fora do catálogo fixo acima.
  // Preço e descrição SEMPRE do servidor (cobrancas_avulsas), nunca do body — mesmo cuidado
  // de honorario_exito/produto_bonus. Criada só por admin em api/cobranca-avulsa-criar.js.
  let cobrancaCtx = null;
  if (proposito === 'cobranca_avulsa') {
    const { cobranca_id } = req.body || {};
    if (!cobranca_id) return res.status(400).json({ error: 'cobranca_id obrigatório' });
    const SB_URL = process.env.VITE_SUPABASE_URL, SB_KEY = process.env.SUPABASE_SERVICE_KEY;
    try {
      const r = await fetch(`${SB_URL}/rest/v1/cobrancas_avulsas?id=eq.${encodeURIComponent(cobranca_id)}&select=id,descricao,valor,valor_pago_pix,status,meio,termo_texto,termo_aceito_em,termo_aceite,dados_nf,parcelas_max,parcelas_sem_juros`, {
        headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(10000),
      });
      const [cob] = r.ok ? await r.json().catch(() => []) : [];
      if (!cob) return res.status(404).json({ error: 'Cobrança não encontrada.' });
      if (cob.status !== 'aberta') return res.status(409).json({ error: 'Esta cobrança já foi paga ou cancelada.' });
      // TERMO DE ACEITE (05/11): cobrança com termo só é paga depois do aceite registrado (api/cobranca-avulsa-termo.js).
      if (cob.termo_texto && !cob.termo_aceito_em) return res.status(409).json({ error: 'Leia e aceite o termo antes de pagar.' });
      const total = Number(cob.valor) || 0;
      if (total <= 0) return res.status(400).json({ error: 'Cobrança sem valor válido.' });
      const jaPagoPix = Number(cob.valor_pago_pix) || 0;
      const saldo = Math.round((total - jaPagoPix) * 100) / 100;
      if (saldo <= 0) return res.status(409).json({ error: 'Esta cobrança já foi coberta.' });
      // BOLETO (07/10, serviços de cartório): R$ 3,49 fixo no MP, absorvido (é a forma mais barata).
      // Cobrança marcada `meio='boleto'` SÓ aceita boleto; as demais aceitam boleto, Pix e cartão.
      const ehBoletoAvulso = metodoPagamento === 'bolbradesco';
      if (cob.meio === 'boleto' && !ehBoletoAvulso) return res.status(400).json({ error: 'Esta cobrança é paga por boleto.' });
      if (ehBoletoAvulso && saldo > TETO_BOLETO_MP) return res.status(409).json({ error: 'Valor acima do teto do boleto do Mercado Pago (R$ 100 mil).' });
      // PIX + CARTÃO COMBINADO — mesmo mecanismo do honorário de êxito (ver comentário lá).
      const pixParcial = metodoPagamento === 'pix' ? Number(req.body?.valor_pix_parcial) : null;
      if (Number.isFinite(pixParcial) && pixParcial > 0) {
        const PISO_PIX_PARCIAL = 5;
        if (pixParcial < PISO_PIX_PARCIAL) return res.status(400).json({ error: `Valor mínimo para Pix parcial: R$ ${PISO_PIX_PARCIAL},00.` });
        if (pixParcial > saldo + 0.01) return res.status(400).json({ error: 'O valor do Pix não pode ser maior que o saldo devido.' });
        valor = Math.round(pixParcial * 100) / 100;
      } else {
        valor = saldo;
      }
      // PARCELAMENTO DA NEGOCIAÇÃO (07/11, dono): a cobrança define até quantas parcelas e até quantas sem juros.
      // Quem soma os juros do parcelado é o PRÓPRIO Mercado Pago, por cima do valor enviado (payer_costs da nossa
      // conta: 12× = +22,11%). Então: cliente assume → envia o saldo cheio; sem juros → envia saldo ÷ (1 + juros
      // do MP para ESTE cartão), para o cliente pagar exatamente o saldo. (Entre 07/11 de manhã e a correção, este
      // ponto somava a nossa tabela ao saldo E o MP somava os juros dele — juros em dobro.)
      let valorBase = valor;
      if (metodoPagamento === 'credit_card') {
        const n = Math.max(1, Math.floor(Number(dadosCartao?.parcelas) || 1));
        const pMax = Number(cob.parcelas_max) || 12;
        if (n > pMax) return res.status(400).json({ error: `Esta cobrança aceita até ${pMax}× no cartão.` });
        const semJuros = Number(cob.parcelas_sem_juros) || 1;
        if (n > 1 && n <= semJuros) {
          let juros;
          try {
            ({ juros } = await jurosDoPagamentoMp({ valor, metodo: dadosCartao?.metodoPagamentoId, bin: dadosCartao?.bin }));
          } catch (e) {
            console.error('[mp-checkout] cobranca_avulsa: sem taxa de juros do MP', e?.message || e);
            return res.status(503).json({ error: 'Não consegui confirmar o parcelamento sem juros agora. Tente em instantes ou escolha 1×.' });
          }
          const enviar = valorAEnviar(valor, n, semJuros, juros);
          if (!(enviar > 0)) return res.status(503).json({ error: 'Não consegui confirmar o parcelamento sem juros agora. Tente em instantes ou escolha 1×.' });
          valor = enviar;
        }
      }
      descricao = String(cob.descricao || 'Cobrança avulsa — BidPro Brasil').slice(0, 250);
      cobrancaCtx = { cobrancaId: cob.id, boleto: ehBoletoAvulso, aceite: cob.termo_aceite || null, nf: cob.dados_nf || null, valorBase };
    } catch (e) {
      console.error('[mp-checkout] cobranca_avulsa: gate falhou', e?.message || e);
      return res.status(503).json({ error: 'Não consegui validar esta cobrança agora. Tente em instantes.' });
    }
  }

  // PLANO ANUAL À VISTA (bug bounty 21/10): o valor vinha do corpo e o plano não ia para o pagamento. Um PIX de
  // R$ 1 com proposito=plano_anual acabava ativado pela reconciliação, e Veículos/Combo anual eram lidos como Pro.
  // Agora o PREÇO É DO SERVIDOR (planos_config.preco_anual; no anual a taxa do cartão fica com a plataforma, então
  // o valor não muda com as parcelas) e o plano vai no metadata para webhook, reconciliação e garantia.
  // Sem `plano` no corpo = front antigo, que só vendia o Pro anual.
  let planoAnualCtx = null;
  if (proposito === 'plano_anual') {
    const planoA = req.body?.plano == null ? 'top2' : String(req.body.plano);
    if (['veiculos', 'combo'].includes(planoA)) return res.status(409).json({ error: 'Este plano não é mais vendido: o Investidor Pro já inclui imóveis e veículos.' }); // plano único (22/12)
    if (planoA !== 'top2') return res.status(400).json({ error: 'Plano anual inválido.' });
    const SB_URL = process.env.VITE_SUPABASE_URL, SB_KEY = process.env.SUPABASE_SERVICE_KEY;
    // Assessoria inclui o Combo (23/10): a tela recusa, e o servidor também (24/10 — o botão do anual pulava a
    // trava da tela). Leitura ilegível = recusa: cobrar R$ 999 de quem já tem o produto é o erro caro.
    if (planoA !== 'top2' && user?.id) {
      let roleA = null;
      try {
        const r = await fetch(`${SB_URL}/rest/v1/perfis?id=eq.${encodeURIComponent(user.id)}&select=role`, {
          headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(10000),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        roleA = (await r.json())?.[0]?.role ?? '';
      } catch (e) { console.error('[mp-checkout] plano_anual: papel', e?.message || e); }
      if (roleA === null) return res.status(503).json({ error: 'Não consegui validar sua conta agora. Tente em instantes.' });
      if (/^assessorado/.test(roleA)) return res.status(409).json({ error: 'Sua assessoria já inclui o Combo: imóveis e veículos, sem mensalidade, enquanto ela estiver ativa.' });
    }
    let precoA = 0;
    try {
      const r = await fetch(`${SB_URL}/rest/v1/planos_config?plano_key=eq.${planoA}&select=preco_anual`, {
        headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(10000),
      });
      const [cfg] = r.ok ? await r.json().catch(() => []) : [];
      precoA = Number(cfg?.preco_anual) || 0;
      if (!r.ok) console.error('[mp-checkout] plano_anual: planos_config', r.status);
    } catch (e) { console.error('[mp-checkout] plano_anual: preço', e?.message || e); }
    if (!(precoA > 0)) return res.status(503).json({ error: 'Não consegui validar o preço agora. Tente em instantes.' });
    valor = precoA;
    planoAnualCtx = { plano: planoA };
  }

  const valorCentavos = Math.round(Number(valor) * 100);
  if (valorCentavos < 100) return res.status(400).json({ error: 'Valor mínimo R$ 1,00' });

  // Trava contra PIX duplicado (21/09) — achada investigando por que uma venda não fechou:
  // duas cobranças PIX reais (payment_id diferentes) do MESMO valor saíram com 1,6s de
  // diferença (duplo clique ou remount da tela de Pix — `criouRef` em PagamentoServico.jsx
  // só protege re-disparo DENTRO do mesmo mount) e as duas expiraram sem ninguém pagar.
  // Só trava PIX: cartão já tem proteção natural (token de uso único).
  // Boleto MP do honorário (07/10): 1 emissão por arrematação a cada 2 min — duplo clique ou
  // tela recarregada não pode deixar dois boletos vivos do mesmo saldo (pagar os dois = um recusado
  // no webhook como valor incompatível, com o dinheiro já na conta).
  if (honorarioCtx?.boleto || cobrancaCtx?.boleto) {
    const rlBol = await checkRateLimit(`mp-boleto:${honorarioCtx?.arrematacaoId || cobrancaCtx?.cobrancaId}`, 1, 120000);
    if (!rlBol.ok) return res.status(429).json({ error: 'Um boleto acabou de ser gerado para esta cobrança. Aguarde 2 minutos antes de gerar outro.' });
  }
  if (metodoPagamento === 'pix') {
    const anchorDup = user?.id || honorarioCtx?.arrematanteId || (cobrancaCtx ? `cobranca-${cobrancaCtx.cobrancaId}` : ip);
    const rlDup = await checkRateLimit(`mp-pix-dup:${anchorDup}:${valorCentavos}`, 1, 8000);
    if (!rlDup.ok) {
      return res.status(429).json({ error: 'Já geramos um Pix para este valor há poucos segundos. Aguarde a tela carregar antes de gerar outro.' });
    }
  }

  // ASSESSORIA — o gate "1 assessoria por contrato" e o PREÇO precisam valer AQUI (10/08).
  // Este endpoint é o que efetivamente COBRA a assessoria (Checkout.jsx → PagamentoServico →
  // /api/mp-checkout), e era o único caminho de assessoria sem gate: ele existia em /api/mp,
  // /api/asaas e /api/auto-contrato — nenhum dos três no caminho do dinheiro. Resultado
  // possível: cliente com assessoria em andamento paga R$ 4.800–6.000, vê "Pagamento
  // aprovado" e não recebe contrato, porque o auto-contrato (fail-closed, correto) recusa
  // DEPOIS. Cobrar e não entregar é o pior desfecho possível — o gate vem antes da cobrança.
  let assessoriaModalidade = null;
  if (proposito === 'assessoria') {
    const SB_URL = process.env.VITE_SUPABASE_URL, SB_KEY = process.env.SUPABASE_SERVICE_KEY;
    const sbGet = (p) => fetch(`${SB_URL}/rest/v1/${p}`, {
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(10000),
    });
    try {
      const [pr] = await (await sbGet(`perfis?id=eq.${encodeURIComponent(user.id)}&select=role`)).json();
      const { podeContratarAssessoria } = await import('./_assessoria.js');
      const gate = await podeContratarAssessoria({ userId: user.id, email: user.email, role: pr?.role || null });
      if (!gate.podeContratar) {
        return res.status(409).json({ error: 'Não é possível contratar a assessoria agora.', motivo: gate.motivo });
      }
      // PREÇO DO SERVIDOR. `transaction_amount` vinha do body do cliente, sem nenhum confronto
      // com `planos_config` — o mesmo cuidado que /api/mp já tem para a assinatura.
      // NÃO é igualdade: o que precisa ser barrado é pagar MENOS que o preço vigente e receber o
      // serviço. Piso = o menor preço vigente (à vista, quando existe); teto de 2× como sanidade.
      // 07/11: a tela passa a enviar o PREÇO (os juros do parcelado são somados pelo próprio MP na
      // fatura — payer_costs); antes enviava preço + juros da tabela nossa e o MP somava os dele por cima.
      const [cfg] = await (await sbGet(`planos_config?plano_key=eq.assessorado&select=preco,preco_vista&limit=1`)).json();
      const vigentes = [cfg?.preco, cfg?.preco_vista].map(Number).filter((n) => n > 0);
      // FAIL-CLOSED: se o preço vigente não veio (linha ausente/renomeada em planos_config),
      // não dá para provar que `valor` bate com o preço de tabela — mesma lógica do catch
      // abaixo, sem preço para conferir contra não é "sem risco", é "não sei".
      if (!vigentes.length) {
        console.error('[mp-checkout] planos_config sem preço vigente para assessorado');
        return res.status(503).json({ error: 'Não consegui validar o preço agora. Tente em instantes.' });
      }
      const piso = Math.min(...vigentes), teto = Math.max(...vigentes) * 2;
      const v = Number(valor);
      if (v < piso - 0.01 || v > teto) {
        return res.status(400).json({ error: 'Valor da assessoria não confere com o preço vigente.' });
      }
      // 07/11 (dono): R$ 5 mil à vista (Pix ou cartão 1×) · R$ 6 mil em até 12× sem juros. Qual das duas é este
      // pagamento sai do preço: o de à vista só vale à vista.
      assessoriaModalidade = Number(cfg?.preco_vista) > 0 && Math.abs(v - Number(cfg.preco_vista)) < 0.01 ? 'vista' : 'parcelada';
    } catch (e) {
      // FAIL-CLOSED: sem conseguir conferir o gate ou o preço, NÃO cobra. Um erro de leitura
      // não pode virar autorização para debitar milhares de reais.
      console.error('[mp-checkout] gate assessoria falhou', e?.message || e);
      return res.status(503).json({ error: 'Não consegui validar a contratação agora. Tente em instantes.' });
    }
  }

  // POLÍTICA DE PARCELAMENTO POR PRODUTO (07/11, dono — src/utils/parcelamento.js POLITICA_PARCELAMENTO, espelho de
  // regra_negocio 'pagamento.parcelamento_por_produto'). Vale no SERVIDOR: a tela só mostra. Cobrança avulsa e
  // honorário têm o próprio bloco acima (a avulsa lê a negociação; o honorário segue o padrão: cliente assume).
  // Sem juros (o BidPro absorve) → envia preço ÷ (1 + juros do MP para ESTE cartão); o preço vai em metadata.valor_base,
  // que é o que a ativação confere (api/_gateway-taxas.js valorConfereComPreco).
  let valorBaseServico = null;
  if (metodoPagamento === 'credit_card' && ['plano_anual', 'assessoria', 'produto_bonus', 'produto_rapido'].includes(proposito)) {
    const pol = proposito === 'plano_anual' ? POLITICA_PARCELAMENTO.plano_anual
      : proposito === 'produto_rapido' ? { parcelas_max: rapidoCtx.parcelas, sem_juros_ate: rapidoCtx.parcelas }
      : proposito === 'produto_bonus' ? POLITICA_PARCELAMENTO.ebook
        : assessoriaModalidade === 'vista' ? POLITICA_PARCELAMENTO.assessoria_vista : POLITICA_PARCELAMENTO.assessoria_parcelada;
    const n = Math.max(1, Math.floor(Number(dadosCartao?.parcelas) || 1));
    if (n > pol.parcelas_max) {
      return res.status(400).json({ error: pol.parcelas_max === 1 ? 'Este valor é à vista: pague em 1× no cartão ou no Pix.' : `Aceita até ${pol.parcelas_max}× no cartão.` });
    }
    if (n > 1 && n <= pol.sem_juros_ate) {
      let enviar = null;
      try {
        const { juros } = await jurosDoPagamentoMp({ valor, metodo: dadosCartao?.metodoPagamentoId, bin: dadosCartao?.bin });
        enviar = valorAEnviar(valor, n, pol.sem_juros_ate, juros);
      } catch (e) { console.error('[mp-checkout] sem juros: taxa do MP indisponível', e?.message || e); }
      if (!(enviar > 0)) return res.status(503).json({ error: 'Não consegui confirmar o parcelamento sem juros agora. Tente em instantes.' });
      valorBaseServico = Number(valor);
      valor = enviar;
    }
  }

  // produto_bonus + cartão: salva o cartão ANTES de cobrar (troca o token único do form por
  // um token novo gerado a partir do cartão salvo). Falhou qualquer etapa → cobra do jeito
  // de sempre com o token original (a compra não pode depender do cartão salvar certo); só
  // não vai converter sozinha depois — fica sem mp_customer_id/mp_card_id.
  // `manterAssinatura` (12/09, achado do dono): a pessoa pode recusar a renovação automática
  // e levar só o produto — default true (o caminho que o bônus foi desenhado para incentivar,
  // mesmo default do checkbox em ProdutoPublico.jsx), só pula o salvamento se vier `false`
  // explícito. Sem o cartão salvo, a cortesia concedida (concede_plano/concede_meses) segue
  // idêntica — só não há o que o cron de conversão (ativar-assinatura-bonus-cron.js) encontre
  // depois, e a cortesia expira sozinha pelo mecanismo que já existe (reconciliar-assinaturas).
  const manterAssinatura = req.body?.manterAssinatura !== false;
  let mpCustomerId = null, mpCardId = null;
  if (proposito === 'produto_bonus' && produtoBonusCtx && manterAssinatura && metodoPagamento === 'credit_card' && dadosCartao?.token) {
    try {
      mpCustomerId = await mpAcharOuCriarCustomer(ACCESS_TOKEN, String(email));
      mpCardId = await mpSalvarCartao(ACCESS_TOKEN, mpCustomerId, dadosCartao.token);
      const chargeToken = await mpTokenDoCartaoSalvo(ACCESS_TOKEN, mpCardId, mpCustomerId);
      dadosCartao = { ...dadosCartao, token: chargeToken };
    } catch (e) {
      console.error('[mp-checkout] não consegui salvar o cartão (cobrando sem salvar):', e?.message || e);
      mpCustomerId = null; mpCardId = null;
    }
  }

  // DADOS DO PAGADOR (24/09) — a "qualidade da integração" do MP estava em 47/100 (mínimo 73);
  // o gap concreto era o `payer` mínimo (só e-mail) deste pagamento direto. O MP pede CPF, nome
  // e sobrenome do comprador e `additional_info.items` (antifraude + aprovação). Vem do PERFIL
  // de quem é dono da cobrança (sessão ou arrematante do honorário), nunca do body. Opcional:
  // perfil sem CPF/nome, ou leitura falhou, a cobrança segue exatamente como antes — dado a
  // mais melhora a nota, dado a menos não pode travar pagamento.
  let payerExtra = {};
  const donoCobranca = user?.id || honorarioCtx?.arrematanteId || null;
  if (donoCobranca) {
    try {
      const SB_URL = process.env.VITE_SUPABASE_URL, SB_KEY = process.env.SUPABASE_SERVICE_KEY;
      const r = await fetch(`${SB_URL}/rest/v1/perfis?id=eq.${encodeURIComponent(donoCobranca)}&select=nome,cpf,cpf_enc,telefone,endereco_cep,endereco_logradouro,endereco_numero`, {
        headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(6000),
      });
      if (!r.ok) console.error('[mp-checkout] perfil do pagador devolveu', r.status, '— segue sem enriquecer');
      const [pf] = r.ok ? await r.json().catch(() => []) : [];
      if (pf) {
        const cpf = await cpfDoRegistro(pf);
        const partes = String(pf.nome || '').trim().split(/\s+/).filter(Boolean);
        const tel = String(pf.telefone || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
        payerExtra = {
          _cpfPerfil: cpf || null,
          ...(cpf && validarCPF(cpf) ? { identification: { type: 'CPF', number: cpf } } : {}),
          ...(partes.length ? { first_name: partes[0], last_name: partes.slice(1).join(' ') || partes[0] } : {}),
        };
        if (tel.length >= 10 || pf.endereco_cep) {
          payerExtra._info = {
            ...(tel.length >= 10 ? { phone: { area_code: tel.slice(0, 2), number: tel.slice(2) } } : {}),
            ...(pf.endereco_cep ? { address: { zip_code: String(pf.endereco_cep).replace(/\D/g, ''), street_name: pf.endereco_logradouro || undefined, street_number: pf.endereco_numero || undefined } } : {}),
          };
        }
      }
    } catch (e) { console.error('[mp-checkout] enriquecer pagador falhou (segue sem):', e?.message || e); }
  }
  // HONORÁRIO PAGO POR TERCEIRO/EMPRESA (30/09): a tela pede o documento e o nome de QUEM PAGA; quando
  // vêm válidos, substituem os do perfil do assessorado (senão o MP receberia o CPF do assessorado com
  // o cartão de outra pessoa — dado trocado para o antifraude). Sem documento, fica como estava.
  // 07/11: COBRANÇA AVULSA NO CARTÃO também. Pelo link, sem conta logada, o MP recebia só o e-mail — e o antifraude
  // recusa valor alto sem documento (William, assessoria R$ 8.000). Ordem: titular do cartão (a tela agora pede) →
  // quem aceitou o termo (cpf, nome, telefone, CEP gravados no aceite) → nada a mais.
  // Dados da NOTA FISCAL (07/11) vêm antes do termo: são completos (endereço inteiro) e foram confirmados na tela.
  if (cobrancaCtx && !payerExtra.identification && cobrancaCtx.nf) {
    const nf = cobrancaCtx.nf;
    const docNf = validarDocumento(nf.doc);
    const partesNf = String(nf.nome || '').trim().split(/\s+/).filter(Boolean).slice(0, 12);
    if (docNf) {
      payerExtra = {
        ...payerExtra,
        identification: { type: docNf.tipo, number: docNf.numero }, _cpfPerfil: docNf.numero,
        ...(partesNf.length ? { first_name: partesNf[0].slice(0, 60), last_name: (partesNf.slice(1).join(' ') || partesNf[0]).slice(0, 120) } : {}),
      };
      if (String(nf.cep || '').length === 8) {
        payerExtra._info = { ...(payerExtra._info || {}), address: { zip_code: nf.cep, street_name: nf.logradouro || undefined, street_number: nf.numero || undefined } };
      }
    }
  }
  if (cobrancaCtx && !payerExtra.identification && cobrancaCtx.aceite) {
    const ac = cobrancaCtx.aceite;
    const cpfAc = String(ac.cpf || '').replace(/\D/g, '');
    const partesAc = String(ac.nome || '').trim().split(/\s+/).filter(Boolean).slice(0, 12);
    const telAc = String(ac.telefone || '').replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
    const cepAc = (String(ac.endereco || '').match(/(\d{5})-?(\d{3})(?!.*\d{5}-?\d{3})/) || []).slice(1).join('');
    payerExtra = {
      ...payerExtra,
      ...(cpfAc.length === 11 && validarCPF(cpfAc) ? { identification: { type: 'CPF', number: cpfAc }, _cpfPerfil: cpfAc } : {}),
      ...(partesAc.length && !payerExtra.first_name ? { first_name: partesAc[0].slice(0, 60), last_name: (partesAc.slice(1).join(' ') || partesAc[0]).slice(0, 120) } : {}),
    };
    if (!payerExtra._info && (telAc.length >= 10 || cepAc.length === 8)) {
      payerExtra._info = {
        ...(telAc.length >= 10 ? { phone: { area_code: telAc.slice(0, 2), number: telAc.slice(2) } } : {}),
        ...(cepAc.length === 8 ? { address: { zip_code: cepAc } } : {}),
      };
    }
  }
  // 07/11: a página do honorário/cobrança só vê o documento MASCARADO dos dados da nota — sem documento no corpo,
  // valem os dados da nota gravados no servidor (documento, nome e endereço de quem paga).
  const nfPag = honorarioCtx?.nf || cobrancaCtx?.nf || null;
  const docCorpo = req.body?.pagador_doc || nfPag?.doc || '';
  const nomeCorpo = req.body?.pagador_doc ? req.body?.pagador_nome : (req.body?.pagador_nome || nfPag?.nome || '');
  if (honorarioCtx || cobrancaCtx) {
    const docPag = validarDocumento(docCorpo);
    if (docPag) {
      const partesPag = String(nomeCorpo || '').trim().split(/\s+/).filter(Boolean).slice(0, 12);
      payerExtra = {
        ...payerExtra,
        identification: { type: docPag.tipo, number: docPag.numero },
        ...(partesPag.length ? { first_name: partesPag[0].slice(0, 60), last_name: (partesPag.slice(1).join(' ') || partesPag[0]).slice(0, 120) } : {}),
      };
      // endereço/telefone do perfil são do ASSESSORADO — não valem para terceiro
      if (docPag.numero !== payerExtra._cpfPerfil) delete payerExtra._info;
    }
  }
  // BOLETO MP (07/10): o MP exige documento, nome e endereço COMPLETO do pagador no próprio `payer`
  // (sem isso recusa a emissão). Vêm do body — é quem paga, que pode não ser o assessorado.
  if (honorarioCtx?.boleto || cobrancaCtx?.boleto) {
    const docPag = validarDocumento(docCorpo);
    const eCorpo = req.body?.endereco || {};
    const e = (eCorpo.cep && eCorpo.logradouro) || !nfPag ? eCorpo : { cep: nfPag.cep, logradouro: nfPag.logradouro, numero: nfPag.numero, bairro: nfPag.bairro, cidade: nfPag.cidade, uf: nfPag.uf };
    const limpa = (v, n) => String(v || '').trim().slice(0, n);
    const cep = String(e.cep || '').replace(/\D/g, '');
    if (!docPag || !payerExtra.first_name || cep.length !== 8 || !e.logradouro || !e.numero || !e.bairro || !e.cidade || !/^[A-Za-z]{2}$/.test(String(e.uf || ''))) {
      return res.status(400).json({ error: 'Para o boleto, informe CPF/CNPJ, nome e endereço completo de quem paga.' });
    }
    payerExtra.address = {
      zip_code: cep, street_name: limpa(e.logradouro, 120), street_number: limpa(e.numero, 20),
      neighborhood: limpa(e.bairro, 80), city: limpa(e.cidade, 80), federal_unit: String(e.uf).toUpperCase(),
    };
  }
  delete payerExtra._cpfPerfil;
  const { _info: payerInfo, ...payerCampos } = payerExtra;

  try {
    const payload = {
      transaction_amount: Number(valor),
      description: String(descricao).slice(0, 256),
      payment_method_id: metodoPagamento || 'pix',
      payer: mpCustomerId ? { type: 'customer', id: mpCustomerId, email: String(email), ...payerCampos } : { email: String(email), ...payerCampos },
      additional_info: {
        items: [{
          id: String(proposito).slice(0, 60),
          title: String(descricao).slice(0, 120),
          description: String(descricao).slice(0, 256),
          category_id: 'services',
          quantity: 1,
          unit_price: Number(valor),
        }],
        ...(payerCampos.first_name || payerInfo ? { payer: { first_name: payerCampos.first_name, last_name: payerCampos.last_name, ...(payerInfo || {}) } } : {}),
      },
      // SEGURANÇA: este endpoint é SEMPRE pagamento avulso de serviço (tipo='servico').
      // Nunca eleva plano/role — senão um cliente pagaria 1x um valor qualquer e o
      // webhook mapearia valor→plano, virando plano vitalício de graça (pagamento único
      // não gera preapproval, então nada revoga). Assinaturas de plano vão por /api/mp
      // (preapproval), onde o preço vem do servidor (planos_config) e é recorrente.
      // produto_bonus é a exceção deliberada: tipo='produto' + external_reference=compra_id
      // (uuid), pro webhook tratar como confirmação de PRODUTO (ehProdutoMp), igual ao
      // Checkout Pro de criarPreferenciaProduto em api/mp.js — reaproveita o confirmador que
      // já existe em vez de duplicar a lógica de concede_plano aqui.
      // honorario_exito: metadata.tipo é o que api/mp-webhook.js (ehHonorarioMp) usa para
      // marcar honorarios_status='pago' — mesmo branch que já atende o Checkout Pro
      // hospedado, agora também alimentado por um pagamento Transparente.
      metadata: produtoBonusCtx
        ? { user_id: user.id, origem: 'tsn-app', tipo: 'produto', proposito, compra_id: produtoBonusCtx.compraId }
        : honorarioCtx
          // dono da cobrança vem do banco (honorarioCtx.arrematanteId), não de `user` — pode
          // não haver sessão nenhuma neste fluxo (ver comentário acima).
          ? { user_id: honorarioCtx.arrematanteId, origem: 'tsn-app', tipo: 'honorario_exito', arrematacao_id: honorarioCtx.arrematacaoId, arrematante_id: honorarioCtx.arrematanteId, taxa_repassada: honorarioCtx.taxa }
          : cobrancaCtx
            // idem: quem paga pode não ter sessão (link repassado a terceiro).
            ? { user_id: user?.id || null, origem: 'tsn-app', tipo: 'cobranca_avulsa', cobranca_id: cobrancaCtx.cobrancaId, valor_base: cobrancaCtx.valorBase }
            : { user_id: user.id, origem: 'tsn-app', tipo: 'servico', proposito, ...(planoAnualCtx ? { plano: planoAnualCtx.plano } : {}), ...(valorBaseServico ? { valor_base: valorBaseServico } : {}) },
      // external_reference sempre presente (score de qualidade da integração MP pede
      // referência externa em toda cobrança). Só o formato do produto (uuid puro) é lido
      // de volta pelo webhook (ehProdutoMp/UUID_RE); os demais levam prefixo — que o
      // próprio UUID_RE rejeita por ser ancorado — porque esses fluxos já discriminam por
      // metadata.tipo, não por external_reference (ver comentário em mp-webhook.js).
      external_reference: produtoBonusCtx
        ? produtoBonusCtx.compraId
        : honorarioCtx
          ? `honorario:${honorarioCtx.arrematacaoId}`
          : cobrancaCtx
            ? `cobranca:${cobrancaCtx.cobrancaId}`
            : `servico:${user.id}:${proposito}`,
      notification_url: urlWebhookMp(),
      statement_descriptor: 'BIDPRO BRASIL',
      // VENCIMENTO DO BOLETO: 7 DIAS (07/10, decisão do dono). Sem este campo o MP aplica o padrão
      // dele (3 dias), que é curto para a parcela "para dar entrada no registro" — a regra é o
      // cliente pagar ANTES de darmos entrada, e boleto vencido vira reemissão manual pela equipe
      // (a trava de 2 min por cobrança impede o próprio cliente de gerar outro na hora).
      // O MP exige offset explícito; fim do dia em Brasília (-03:00) para o dia 7 valer inteiro.
      ...(honorarioCtx?.boleto || cobrancaCtx?.boleto ? { date_of_expiration: vencimentoBoleto(DIAS_BOLETO) } : {}),
    };

    // Cartão de crédito: requer token gerado pelo SDK MP no frontend
    if (metodoPagamento === 'credit_card' && dadosCartao?.token) {
      payload.token = dadosCartao.token;
      payload.installments = dadosCartao.parcelas || 1;
      payload.payment_method_id = dadosCartao.metodoPagamentoId;
      // SEGUNDA BARREIRA (07/11): a bandeira que a tela mandou é conferida pelo BIN na API do MP. Até 07/11 a tela
      // consultava com `bin=` (filtro ignorado) e todo cartão ia como 'master' — Visa/Elo recebiam 400 "Invalid
      // payment_method_id" (William, Marcos). Front antigo em cache ainda pode mandar errado; o servidor corrige.
      const bandeira = await bandeiraDoBinMp(dadosCartao.bin, payload.transaction_amount);
      if (bandeira && bandeira !== payload.payment_method_id) {
        console.warn('[mp-checkout] bandeira corrigida pelo BIN', payload.payment_method_id, '→', bandeira);
        payload.payment_method_id = bandeira;
      }
    }

    // Chave idempotente.
    // - Cartão: o token é single-use → a chave determinística já impede duplicar a
    //   cobrança num retry do MESMO token (double-submit).
    // - PIX: sem nonce, uma NOVA tentativa do mesmo valor recai no pagamento anterior
    //   (que pode ter expirado/sido cancelado), quebrando o fluxo do cliente. Por isso
    //   a chave leva um componente único por tentativa (idempotencyKey do front, se
    //   enviado, ou timestamp). PIX não gera cobrança automática — cada QR é pago à parte.
    const payerAnchor = user?.id || honorarioCtx?.arrematanteId || (cobrancaCtx ? `cobranca-${cobrancaCtx.cobrancaId}` : 'anon');
    const idemBase = `tsn-${payerAnchor}-${payload.token || 'pix'}-${payload.transaction_amount || 0}`;
    const idemKey = payload.token
      ? idemBase
      : `${idemBase}-${String(req.body?.idempotencyKey || Date.now()).slice(0, 40)}`;
    // deviceId (21/09): fingerprint gerado pelo SDK do MP no navegador (window.MP_DEVICE_
    // SESSION_ID, já carregado nesta tela pra tokenizar o cartão) — repassado no header que
    // o motor antifraude do MP espera. Opcional: se o front não mandar (SDK bloqueado por
    // adblock, por ex.), a cobrança segue sem o fingerprint, só com aprovação potencialmente
    // mais conservadora — nunca bloqueia o pagamento por isso.
    const deviceId = req.body?.deviceId ? String(req.body.deviceId).slice(0, 200) : null;
    // SDK oficial (24/09, qualidade MP "SDK do backend") — mesma chave, mesmo device ID, mesmo corpo.
    // Erro HTTP do MP (status > 0) → a mesma resposta 422 de antes; falha de REDE (status 0) sobe
    // para o catch de fora, como o `fetch` fazia.
    let data, erroMp = false;
    try {
      data = await mpSdk.criarPagamento(payload, { idempotencyKey: idemKey, deviceId });
    } catch (e) {
      if (!e.status) throw e;
      erroMp = true;
      data = { message: e.message, cause: e.causa, status: e.status };
    }
    // Pentest 19/12 (#738 a): o desconto do "sem juros" é calculado com o BIN que o NAVEGADOR informa. A
    // bandeira o próprio MP confere (erro 3028), mas o BIN dentro da mesma bandeira não. Se o cartão que
    // pagou não é o do BIN usado no cálculo, fica no log de erros do servidor para conferência.
    const binPago = String(data?.card?.first_six_digits || '');
    if (!erroMp && dadosCartao?.bin && binPago && binPago !== String(dadosCartao.bin).slice(0, 6)) {
      console.error('[mp-checkout] BIN informado difere do cartão que pagou (conferir o valor do sem juros)', { pagamento: data?.id, parcelas: dadosCartao?.parcelas });
    }

    if (erroMp) {
      // 07/11: registra a bandeira enviada e a cobrança — no caso do William só havia o "Invalid payment_method_id",
      // sem como saber que bandeira foi mandada nem de qual cobrança era.
      console.error('[mp-checkout] erro MP:', data, '| bandeira enviada:', dadosCartao?.metodoPagamentoId || metodoPagamento, '| parcelas:', dadosCartao?.parcelas, '| cobranca:', cobrancaCtx?.cobrancaId || null);
      const codigoMp = data?.cause?.[0]?.code || 'unknown';
      // Recusa na hora não vira pagamento no Mercado Pago, então não chega pelo webhook: sem este registro ela não
      // existia em lugar nenhum (Admin → Financeiro → Vendas lê daqui).
      if (payload.token) await auditLogAte({ acao: 'cartao_recusado', user_id: user?.id || honorarioCtx?.arrematanteId || null, ip, detalhes: { ref: payload.external_reference, gateway: 'mercadopago', codigo: codigoMp, motivo: String(data?.message || '').slice(0, 160) }, sucesso: false });
      // 3028/Invalid payment_method_id = a BANDEIRA que mandamos não confere com o cartão — falha nossa, não
      // recusa do banco. Dizer "cartão recusado" fazia o cliente achar que o banco negou (William, 07/11).
      const bandeiraErrada = String(codigoMp) === '3028' || /payment_method_id/i.test(String(data?.message || ''));
      // 07/11: o MP recusar o PEDIDO (não o banco recusar o cartão) é defeito nosso ou de integração. Em honorário
      // e cobrança avulsa (valores altos, cliente de assessoria) a equipe fica sabendo na hora — antes o cliente
      // ia ao Asaas e o defeito sumia (Marcos 17/09, William 07/11).
      if (honorarioCtx || cobrancaCtx) {
        alertarErro({ rota: 'mp-checkout/pedido-recusado', erro: `Mercado Pago recusou o pedido (${codigoMp}: ${String(data?.message || '').slice(0, 120)}) — ${cobrancaCtx ? `cobrança ${cobrancaCtx.cobrancaId}` : `honorário ${honorarioCtx.arrematacaoId}`}, bandeira ${dadosCartao?.metodoPagamentoId || metodoPagamento}, ${dadosCartao?.parcelas || 1}x`, extra: { codigoMp: String(codigoMp) } });
      }
      return res.status(422).json({
        error: bandeiraErrada
          ? 'Não conseguimos identificar a bandeira do cartão. Nada foi cobrado. Atualize a página e tente de novo; se repetir, fale com o Atendimento.'
          : 'Pagamento recusado. Verifique os dados do cartão ou tente outro cartão.',
        codigo: codigoMp,
      });
    }

    // user_id da auditoria é uuid de USUÁRIO — payerAnchor pode ser um prefixo sintético
    // ('cobranca-<uuid>') pra idempotência, que não é isso; nesse caso fica null e o
    // cobranca_id vai em `detalhes`, onde já é livre (jsonb).
    await auditLog({
      acao: 'mp_checkout_criado',
      user_id: user?.id || honorarioCtx?.arrematanteId || null,
      ip,
      detalhes: { payment_id: data.id, valor, metodo: metodoPagamento, ...(cobrancaCtx ? { cobranca_id: cobrancaCtx.cobrancaId } : {}) },
      sucesso: true,
    });

    // Grava o cartão salvo na compra (best-effort — ver comentário no bloco que gerou
    // mpCustomerId/mpCardId acima). A confirmação da compra em si (status='ativo',
    // concede_plano) é feita pelo webhook, não aqui.
    if (produtoBonusCtx && mpCustomerId && mpCardId && data.status === 'approved') {
      try {
        const SB_URL = process.env.VITE_SUPABASE_URL, SB_KEY = process.env.SUPABASE_SERVICE_KEY;
        const patch = await fetch(`${SB_URL}/rest/v1/compras_produtos?id=eq.${produtoBonusCtx.compraId}`, {
          method: 'PATCH',
          headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
          body: JSON.stringify({ mp_customer_id: mpCustomerId, mp_card_id: mpCardId }),
        });
        if (!patch.ok) console.error('[mp-checkout] produto_bonus: gravar cartão salvo devolveu', patch.status);
      } catch (e) { console.error('[mp-checkout] produto_bonus: gravar cartão salvo falhou:', e?.message || e); }
    }

    // 07/11: recusa do BANCO em honorário/cobrança avulsa também avisa a equipe, com o motivo do MP
    // (cc_rejected_high_risk = antifraude; insufficient_amount = limite) — é cliente de assessoria tentando pagar.
    if (data.status === 'rejected' && (honorarioCtx || cobrancaCtx)) {
      console.error('[mp-checkout] cartão recusado pelo banco', data.id, data.status_detail, cobrancaCtx?.cobrancaId || honorarioCtx?.arrematacaoId);
      alertarErro({ rota: 'mp-checkout/cartao-recusado', erro: `Cartão recusado no Mercado Pago (${data.status_detail}) — ${cobrancaCtx ? `cobrança ${cobrancaCtx.cobrancaId}` : `honorário ${honorarioCtx.arrematacaoId}`}, pagamento ${data.id}, ${dadosCartao?.parcelas || 1}x`, extra: { statusDetail: data.status_detail } });
    }

    return res.status(200).json({
      ok: true,
      paymentId: data.id,
      status: data.status,
      statusDetalhe: data.status_detail,
      // PIX: QR code
      qrCode: data.point_of_interaction?.transaction_data?.qr_code || null,
      qrCodeBase64: data.point_of_interaction?.transaction_data?.qr_code_base64 || null,
      // Boleto
      boletoUrl: data.transaction_details?.external_resource_url || null,
      linhaDigitavel: data.transaction_details?.digitable_line || data.barcode?.content || null,
      vencimento: data.date_of_expiration ? String(data.date_of_expiration).slice(0, 10) : null,
      ...(honorarioCtx?.boleto ? { valor: Number(valor), taxa: honorarioCtx.taxa, honorario: Math.round((Number(valor) - honorarioCtx.taxa) * 100) / 100 } : {}),
    });
  } catch (e) {
    console.error('[mp-checkout]', e.message);
    return res.status(500).json({ error: 'Erro interno no pagamento' });
  }
}
