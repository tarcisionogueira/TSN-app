import { iniciarCheckoutMeta } from './_meta-produto.js';
import { prepararCheckoutRapido, registrarAceiteRapido } from './_checkout-rapido.js';
import { checkRateLimit, getIP, rateLimitedRes } from './_rate-limit.js';
import { auditLog, auditLogAte } from './_audit.js';
import { alertarErro } from './_error-alert.js';
import { cpfDoRegistro, hashCpf, encryptCpf, cpfCriptoAtivo, validarCPF, validarDocumento } from './_cpf.js';
import { podeContratarAssessoria } from './_assessoria.js';
import { honorarioComTaxa, cartaoAsaasComTaxa, honorarioSoPorPix, cartaoCursoParcelado } from '../src/utils/taxaHonorario.js';
import { logAtividade } from './_atividade.js';
import { planoDaAssinaturaAsaas } from './_recorrencia-unica.js';
import { pedidoRepetido, CORPO_REPETIDO } from './_pedido-unico.js';
import { enviarEmail } from './_email.js';
import { avisarNoCelular } from './_push-equipe.js';
import { faltaNaConta, lerContaAsaas, validadeCertificado } from './_parceiro-fiscal.js';

// CPF do usuário autenticado: decifra o cpf_enc do próprio perfil (não confia
// no CPF que veio do body). Fallback ao body só durante a transição da cifra.
async function cpfAutenticado(userId, cpfBody) {
  const fb = String(cpfBody || '').replace(/\D/g, '') || null;
  if (!userId) return fb;
  try {
    const r = await fetch(
      `${process.env.VITE_SUPABASE_URL}/rest/v1/perfis?id=eq.${userId}&select=cpf,cpf_enc`,
      { headers: { apikey: process.env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY}` } }
    );
    if (!r.ok) return fb;
    const [row] = await r.json();
    return (await cpfDoRegistro(row)) || fb;
  } catch { return fb; }
}
// Vencimento das cobranças avulsas/pagamento único (21/09, achado investigando por que a
// antecipação do Marcos foi negada): o requisito nº5 do Asaas pra liberar antecipação de
// cartão é "vencimento respeita o prazo mínimo de 8 dias úteis" — e toda cobrança daqui
// nascia com `dueDate` = HOJE (linha original: `new Date().toISOString().split('T')[0]`),
// então NENHUMA cobrança criada por este arquivo jamais poderia ser antecipada, tivesse o
// ramo/KYC certo ou não. Isso não atrasa o cliente: `billingType: 'UNDEFINED'` deixa pagar
// por cartão/Pix/boleto na hora, em qualquer data — `dueDate` aqui é só o prazo formal da
// fatura, não uma trava de quando o cliente PODE pagar (ele paga imediato no link/checkout
// hospedado, como sempre). +12 dias corridos cobre 8 dias úteis mesmo com 2 fins de semana
// no meio, sem precisar de calendário de feriados pra uma folga de segurança.
function vencimentoAntecipavel() {
  const d = new Date();
  d.setDate(d.getDate() + 12);
  return d.toISOString().split('T')[0];
}

// Define ASAAS_ENV=sandbox na Vercel para testar sem cobrar de verdade.
// Em produção (default) usa a URL real do Asaas.
const ASAAS_URL = process.env.ASAAS_ENV === 'sandbox'
  ? 'https://api-sandbox.asaas.com/v3'
  : 'https://api.asaas.com/v3';
// .trim() remove espaços/quebras de linha acidentais ao colar a chave
const API_KEY = (process.env.ASAAS_API_KEY || '').trim();

// Fallback hardcoded caso o Supabase não retorne
const PLANOS_FALLBACK = {
  // 24/10: reserva alinhada ao planos_config (era 49,90/449,90 — se a leitura falhasse, cobrava abaixo do preço).
  top2:              { nome: 'Investidor Pro',              valor: 89.90,    ciclo: 'MONTHLY', maxPayments: undefined },
  top2_anual:        { nome: 'Investidor Pro (Anual)',      valor: 899.00,   ciclo: 'YEARLY',  maxPayments: undefined }, // recorrente anual (renova = regra c)
  clube:             { nome: 'Clube de Negócios (Mensal)',  valor: 5000.00,  ciclo: 'MONTHLY', maxPayments: undefined },
  clube_vista:       { nome: 'Clube de Negócios (À Vista)', valor: 48000.00, avulso: true },
  assessorado:       { nome: 'Assessorado (12× R$ 500)',   valor: 500.00,   ciclo: 'MONTHLY', maxPayments: 12 },
  assessorado_vista: { nome: 'Assessorado (À Vista)',       valor: 4800.00,  avulso: true },
  // 20/10: segunda trilha (ver "DUAS TRILHAS" em _webhook-core.js). O plano vai na externalReference.
  // Veículos e Combo saíram de venda em 22/12 (o Investidor Pro inclui veículos): sem fallback = "plano inválido".
};

async function getPlanosConfig() {
  try {
    const res = await fetch(
      `${process.env.VITE_SUPABASE_URL}/rest/v1/planos_config?select=plano_key,nome,preco,preco_vista,preco_anual&ativo=eq.true`,
      { headers: { apikey: process.env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY}` } }
    );
    if (!res.ok) return PLANOS_FALLBACK;
    const rows = await res.json();
    const cfg = {};
    for (const r of rows) {
      // mensal / assinatura
      cfg[r.plano_key] = {
        ...PLANOS_FALLBACK[r.plano_key],
        nome: r.nome,
        valor: Number(r.preco),
      };
      // variante à vista (assessorado_vista, clube_vista)
      if (r.preco_vista != null) {
        const key = `${r.plano_key}_vista`;
        cfg[key] = {
          ...PLANOS_FALLBACK[key],
          nome: `${r.nome} (À Vista)`,
          valor: Number(r.preco_vista),
        };
      }
      // variante ANUAL RECORRENTE (top2_anual): cycle YEARLY, renova indefinido (regra c).
      if (r.preco_anual != null) {
        const key = `${r.plano_key}_anual`;
        cfg[key] = {
          ...PLANOS_FALLBACK[key],
          nome: `${r.nome} (Anual)`,
          valor: Number(r.preco_anual),
          ciclo: 'YEARLY',
          maxPayments: undefined,
        };
      }
    }
    return { ...PLANOS_FALLBACK, ...cfg };
  } catch {
    return PLANOS_FALLBACK;
  }
}

async function asaasPost(path, body) {
  const res = await fetch(`${ASAAS_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'access_token': API_KEY },
    body: JSON.stringify(body),
  });
  // `status` no erro (11/12): quem refaz a chamada precisa separar RECUSA (4xx: nada foi criado) de falha técnica
  // (5xx, corpo ilegível, rede), em que a cobrança pode ter nascido no Asaas mesmo sem resposta.
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) {
    const e = new Error(data?.errors?.[0]?.description || `Erro Asaas (${res.status})`);
    e.status = res.ok ? 502 : res.status;
    e.code = data?.errors?.[0]?.code || null;
    throw e;
  }
  return data;
}

const soDig = (s) => String(s || '').replace(/\D/g, '');
function luhnOk(n) {
  let soma = 0;
  for (let i = 0; i < n.length; i++) {
    let d = Number(n[n.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    soma += d;
  }
  return soma % 10 === 0;
}
// Cartão digitado na NOSSA tela (13/12, dono: "a tela do Asaas é feia e tira credibilidade"). Valida o formato e monta
// os campos que o Asaas pede para cobrar na hora. O número do cartão só passa por aqui a caminho do Asaas: não é
// gravado, nem logado, nem posto em mensagem de erro. Devolve { erro } ou { campos }.
function camposCartao(c, { cpf, email, telefone, ip }) {
  const numero = soDig(c?.numero), cvv = soDig(c?.cvv), cep = soDig(c?.cep);
  const mes = Number(soDig(c?.mes)); let ano = soDig(c?.ano);
  if (ano.length === 2) ano = `20${ano}`;
  const titular = String(c?.titular || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const numEnd = String(c?.numero_endereco || '').trim().slice(0, 10);
  const tel = soDig(telefone).replace(/^55(?=\d{10,11}$)/, '');
  if (numero.length < 13 || numero.length > 19 || !luhnOk(numero)) return { erro: 'Confira o número do cartão.' };
  const agora = new Date(), fimValidade = new Date(Number(ano), mes, 1);
  if (!(mes >= 1 && mes <= 12) || ano.length !== 4 || fimValidade <= agora) return { erro: 'Confira a validade do cartão (MM/AA).' };
  if (cvv.length < 3 || cvv.length > 4) return { erro: 'Confira o código de segurança (CVV).' };
  if (titular.split(' ').length < 2) return { erro: 'Digite o nome como está impresso no cartão.' };
  if (cep.length !== 8) return { erro: 'Informe o CEP do titular do cartão.' };
  if (!numEnd) return { erro: 'Informe o número do endereço.' };
  if (tel.length < 10 || tel.length > 11) return { erro: 'Informe o seu WhatsApp com DDD.' };
  if (!cpf) return { erro: 'Informe o seu CPF.' };
  return {
    campos: {
      creditCard: { holderName: titular, number: numero, expiryMonth: String(mes).padStart(2, '0'), expiryYear: ano, ccv: cvv },
      creditCardHolderInfo: { name: titular, email, cpfCnpj: cpf, postalCode: cep, addressNumber: numEnd, phone: tel, mobilePhone: tel.length === 11 ? tel : undefined },
      remoteIp: ip,
    },
  };
}

// Lê `body.cartao` (cartão digitado na nossa tela) com o freio por IP contra teste de cartão em massa e o telefone
// do corpo ou do perfil. Devolve { campos } (null quando não veio cartão) ou { status, json } para responder.
async function cartaoDoCorpo({ body, cpf, email, userId, ip }) {
  if (!body?.cartao || typeof body.cartao !== 'object') return { campos: null };
  const rlc = await checkRateLimit(`asaas-cartao:${ip}`, 8, 3600_000);
  if (!rlc.ok) return { limitado: rlc.resetAt };
  let tel = body.telefone;
  if (!tel && userId) {
    const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL, SVC = process.env.SUPABASE_SERVICE_KEY;
    const pr = await fetch(`${SB}/rest/v1/perfis?id=eq.${userId}&select=telefone`, { headers: { apikey: SVC, Authorization: `Bearer ${SVC}` } });
    if (!pr.ok) console.error('[asaas cartão] telefone do perfil ilegível:', pr.status);
    else tel = (await pr.json().catch(() => []))?.[0]?.telefone || '';
  }
  const cc = camposCartao(body.cartao, { cpf: String(cpf || '').replace(/\D/g, ''), email, telefone: tel, ip });
  if (cc.erro) return { status: 400, json: { error: cc.erro } };
  return { campos: cc.campos };
}
// Responde à leitura do cartão quando ela recusou (formato ou freio). true = já respondeu.
function responderCartao(res, lido) {
  if (lido.limitado) { rateLimitedRes(res, lido.limitado); return true; }
  if (lido.status) { res.status(lido.status).json(lido.json); return true; }
  return false;
}
// Erro do Asaas ao cobrar o cartão: 4xx = recusa (do cartão ou dos dados) → motivo para a tela, sem refazer.
async function recusaCartao(res, e, { userId, ip, ref }) {
  if (!(e?.status >= 400 && e.status < 500)) return false;
  await auditLogAte({ acao: 'cartao_recusado', user_id: userId || null, ip, detalhes: { ref, codigo: e.code, motivo: String(e.message || '').slice(0, 160) }, sucesso: false });
  res.status(402).json({ error: 'cartao_recusado', motivo: String(e.message || '').slice(0, 200) });
  return true;
}

async function asaasGet(path) {
  const res = await fetch(`${ASAAS_URL}${path}`, {
    headers: { 'access_token': API_KEY },
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error(`Asaas retornou resposta inválida (${res.status})`); }
  if (!res.ok) throw new Error(data.errors?.[0]?.description || data.message || 'Erro Asaas');
  return data;
}

async function asaasPut(path, body) {
  const res = await fetch(`${ASAAS_URL}${path}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'access_token': API_KEY },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.errors?.[0]?.description || 'Erro Asaas');
  return data;
}

async function asaasDelete(path) {
  const res = await fetch(`${ASAAS_URL}${path}`, { method: 'DELETE', headers: { 'access_token': API_KEY } });
  if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.errors?.[0]?.description || `Erro Asaas ${res.status}`); }
  return true;
}

async function getAuthUserNode(req) {
  const auth = req.headers.authorization || req.headers['authorization'] || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  try {
    const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const ANON_KEY = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${token}` },
    });
    if (!r.ok) return null;
    return r.json();
  } catch { return null; }
}

export default async function handler(req, res) {
  if (await pedidoRepetido(req, 'asaas')) { res.status(409).json(CORPO_REPETIDO); return; } // comando repetido pela rede/navegador (30/10)
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  if (!API_KEY) {
    return res.status(500).json({ error: 'Chave do Asaas não configurada no servidor (ASAAS_API_KEY).' });
  }

  const ip = getIP(req);
  const rl = await checkRateLimit(`asaas:${ip}`, 20, 60_000);
  if (!rl.ok) return rateLimitedRes(res, rl.resetAt);

  // Ações do usuário exigem autenticação
  let { action, ...body } = req.body || {};
  const userActions = ['criar_assinatura', 'gerenciar_assinatura', 'criar_cobranca_avulsa', 'cancelar_assinatura', 'sync_customer', 'parceiro_carteira', 'pagar_fatura_na_tela'];
  let authUser = null;

  // CHECKOUT RÁPIDO (13/12, dono): link de campanha, sem senha e sem código por e-mail. Prepara a conta
  // (nova com senha aleatória, ou a existente) e segue pelo MESMO ramo `criar_cobranca_avulsa` abaixo —
  // preço, split, oferta e rastreamento são os de sempre. Ver api/_checkout-rapido.js.
  let checkoutRapido = null;
  if (action === 'checkout_rapido') {
    if (!['ebook', 'curso'].includes(body.produto_tipo) || !body.produto_id) return res.status(400).json({ error: 'Produto inválido' });
    const prep = await prepararCheckoutRapido({ body, ip });
    if (prep.erro) return res.status(prep.status || 400).json({ error: prep.erro });
    checkoutRapido = prep;
    authUser = { id: prep.userId, email: prep.email };
    body.nome = prep.nome; body.email = prep.email;
    action = 'criar_cobranca_avulsa';
    await registrarAceiteRapido({ userId: prep.userId, email: prep.email, produtoRef: `${body.produto_tipo}_${body.produto_id}`, valor: body.valor_exibido, termosVersao: body.termos_versao, ip, userAgent: req.headers['user-agent'] });
  }
  // Status do pagamento para quem pagou sem conta logada: o id da compra é a credencial (UUID imprevisível).
  if (action === 'checkout_rapido_status') {
    const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const SVC = process.env.SUPABASE_SERVICE_KEY;
    const cid = String(body.compra_id || '');
    if (!/^[0-9a-f-]{36}$/i.test(cid)) return res.status(400).json({ error: 'compra_invalida' });
    const r = await fetch(`${SB}/rest/v1/compras_produtos?id=eq.${cid}&select=status`, { headers: { apikey: SVC, Authorization: `Bearer ${SVC}` } });
    if (!r.ok) return res.status(503).json({ error: 'leitura_falhou' });
    const [c] = await r.json();
    return res.status(200).json({ pago: c?.status === 'ativo' });
  }

  if (userActions.includes(action) && !checkoutRapido) {
    authUser = await getAuthUserNode(req);
    if (!authUser?.id) return res.status(401).json({ error: 'Não autorizado' });
    const emailBody = body.email;
    if (emailBody && authUser.email !== emailBody) {
      auditLog({ acao: 'asaas_email_mismatch', user_id: authUser.id, ip, detalhes: { action }, sucesso: false });
      return res.status(403).json({ error: 'Email não corresponde ao usuário autenticado' });
    }
  }

  try {
    // ── Fallback de gateway (18/09, pedido do dono): Asaas TRANSPARENTE quando o MP recusa
    // o cartão em honorário/cobrança avulsa — mesmo modelo já usado em Checkout.jsx pra
    // assinatura de plano ("Continuar pelo Asaas" com 1 clique), estendido aqui pros dois
    // fluxos SEM LOGIN (a posse do link — arrematacao_id/cobranca_id imprevisível — é a
    // credencial, mesmo modelo de api/mp-checkout.js). Preço SEMPRE recalculado aqui, nunca
    // aceito do corpo da requisição. `externalReference` segue a MESMA convenção de
    // `servico|`/`[servico]` já usada no webhook: `honorario|<arrematacao_id>` e
    // `cobranca_avulsa|<cobranca_id>` — api/asaas-webhook.js reconhece os dois e credita
    // honorarios_recebimentos/cobrancas_avulsas automaticamente (mesma lógica de
    // api/mp-webhook.js), sem depender de alguém dar baixa manual.
    if (action === 'criar_cobranca_fallback') {
      const { proposito: propFallback, arrematacao_id, cobranca_id, nome, email, cpf: cpfBody, documento: docBody, endereco, meio: meioBody, parcelas: parcelasBody } = body;
      if (!email) return res.status(400).json({ error: 'email obrigatório' });
      // 18/09, pedido do dono: pagamento exige endereço completo (dados pra emissão de NF),
      // não só CPF. Mesma checagem de completude do Checkout.jsx (enderecoOk).
      // 07/11: sem endereço/documento na tela, valem os dados da NOTA FISCAL gravados no servidor (a página só vê o
      // documento mascarado). A checagem de endereço completo foi para depois da leitura da cobrança.
      let end = endereco || {};
      let nfFallback = null;
      const SB = process.env.VITE_SUPABASE_URL, SVC = process.env.SUPABASE_SERVICE_KEY;
      let saldo, descricao, externalReference, arrematanteId = null, refsIrmas = [];
      let billingType = 'UNDEFINED', valorCobrado = null, taxaHon = 0, nParcelas = 1;

      if (propFallback === 'honorario_exito') {
        if (!arrematacao_id) return res.status(400).json({ error: 'arrematacao_id obrigatório' });
        const r = await fetch(`${SB}/rest/v1/arrematacoes?id=eq.${encodeURIComponent(arrematacao_id)}&select=id,arrematante_id,honorarios_valor,honorarios_status,dados_nf`, {
          headers: { apikey: SVC, Authorization: `Bearer ${SVC}` }, signal: AbortSignal.timeout(10000),
        });
        const [arr] = r.ok ? await r.json().catch(() => []) : [];
        if (!arr) return res.status(404).json({ error: 'Arrematação não encontrada.' });
        if (['pago', 'distribuido'].includes(arr.honorarios_status)) return res.status(409).json({ error: 'Os honorários desta arrematação já foram pagos.' });
        const total = Number(arr.honorarios_valor) || 0;
        if (total <= 0) return res.status(400).json({ error: 'Honorários ainda não calculados para esta arrematação.' });
        const recR = await fetch(`${SB}/rest/v1/honorarios_recebimentos?arrematacao_id=eq.${encodeURIComponent(arrematacao_id)}&status=eq.confirmado&select=valor`, {
          headers: { apikey: SVC, Authorization: `Bearer ${SVC}` }, signal: AbortSignal.timeout(10000),
        });
        // Não ler o que já entrou NÃO é "nada entrou": cobraria o total de novo (bug bounty 11/12).
        if (!recR.ok) return res.status(503).json({ error: 'Não foi possível conferir o saldo agora. Tente de novo em instantes.' });
        const confirmados = await recR.json();
        const jaRecebido = confirmados.reduce((s, x) => s + Number(x.valor || 0), 0);
        saldo = Math.round((total - jaRecebido) * 100) / 100;
        if (saldo <= 0) return res.status(409).json({ error: 'Os honorários desta arrematação já foram cobertos por outros recebimentos.' });
        // Acima do teto do boleto o honorário é só por Pix estático da conta (11/12, dono) — a tela já esconde
        // boleto e cartão; aqui a regra vale também para quem chama a API direto.
        if (honorarioSoPorPix(saldo)) return res.status(409).json({ error: 'pix_estatico', mensagem: 'Para este valor o pagamento é por Pix da conta da empresa, na própria tela de pagamento.' });
        // BOLETO (principal) ou CARTÃO (reserva quando o MP recusa) — sem Pix, e com a TAXA do meio
        // repassada ao cliente por cima do saldo (30/09, decisão do dono; regra única em
        // src/utils/taxaHonorario.js). A taxa viaja no externalReference para o webhook separar
        // honorário (líquido) de taxa ao dar baixa.
        const meio = meioBody === 'boleto' ? 'boleto_asaas' : 'cartao_asaas';
        const cob = honorarioComTaxa(saldo, meio);
        billingType = meio === 'boleto_asaas' ? 'BOLETO' : 'CREDIT_CARD';
        valorCobrado = cob.total;
        taxaHon = cob.taxa;
        // Cartão PARCELADO pelo Asaas (11/12): a partir de 2× a tarifa da faixa é do cliente (regra de 21/10).
        if (billingType === 'CREDIT_CARD' && Number(parcelasBody) > 1) {
          const c = cartaoAsaasComTaxa(saldo, parcelasBody, 1);
          nParcelas = c.parcelas; valorCobrado = c.total; taxaHon = c.taxa;
        }
        descricao = `Honorários de êxito — BidPro Brasil (honorário R$ ${saldo.toFixed(2)} + taxa ${meio === 'boleto_asaas' ? 'do boleto' : 'do cartão'} R$ ${taxaHon.toFixed(2)})`;
        externalReference = `honorario|${arr.id}|taxa:${taxaHon.toFixed(2)}`;
        // As referências possíveis deste honorário (boleto, cartão à vista e cada faixa do parcelado), para
        // achar cobrança pendente de clique anterior — ver "UMA COBRANÇA VÁLIDA" abaixo.
        refsIrmas = [...new Set([
          ...['boleto_asaas', 'cartao_asaas'].map((m) => honorarioComTaxa(saldo, m).taxa),
          ...[2, 7].map((n) => cartaoAsaasComTaxa(saldo, n, 1).taxa),
        ].map((t) => `honorario|${arr.id}|taxa:${t.toFixed(2)}`))];
        arrematanteId = arr.arrematante_id;
        nfFallback = arr.dados_nf || null;
      } else if (propFallback === 'cobranca_avulsa') {
        if (!cobranca_id) return res.status(400).json({ error: 'cobranca_id obrigatório' });
        const r = await fetch(`${SB}/rest/v1/cobrancas_avulsas?id=eq.${encodeURIComponent(cobranca_id)}&select=id,descricao,valor,valor_pago_pix,status,termo_texto,termo_aceito_em,dados_nf,parcelas_sem_juros,parcelas_max`, {
          headers: { apikey: SVC, Authorization: `Bearer ${SVC}` }, signal: AbortSignal.timeout(10000),
        });
        const [cob] = r.ok ? await r.json().catch(() => []) : [];
        if (!cob) return res.status(404).json({ error: 'Cobrança não encontrada.' });
        if (cob.status !== 'aberta') return res.status(409).json({ error: 'Esta cobrança já foi paga ou cancelada.' });
        // TERMO DE ACEITE (05/11) — mesma trava do api/mp-checkout.js: sem aceite registrado, não cobra.
        if (cob.termo_texto && !cob.termo_aceito_em) return res.status(409).json({ error: 'Leia e aceite o termo antes de pagar.' });
        const total = Number(cob.valor) || 0;
        if (total <= 0) return res.status(400).json({ error: 'Cobrança sem valor válido.' });
        const jaPagoPix = Number(cob.valor_pago_pix) || 0;
        saldo = Math.round((total - jaPagoPix) * 100) / 100;
        if (saldo <= 0) return res.status(409).json({ error: 'Esta cobrança já foi coberta.' });
        descricao = String(cob.descricao || 'Cobrança avulsa — BidPro Brasil').slice(0, 250);
        externalReference = `cobranca_avulsa|${cob.id}`;
        // Meio escolhido na tela (11/12, Asaas principal): boleto à vista ou cartão em até `parcelas_max`;
        // sem meio = link do Asaas com a escolha lá (comportamento anterior). As parcelas sem juros
        // negociadas na cobrança ficam com o BidPro; acima delas a tarifa da faixa é do cliente.
        if (meioBody === 'boleto') billingType = 'BOLETO';
        else if (meioBody === 'cartao') {
          billingType = 'CREDIT_CARD';
          const maxP = Math.min(Number(cob.parcelas_max) || 12, 12);
          const c = cartaoAsaasComTaxa(saldo, Math.min(Number(parcelasBody) || 1, maxP), Number(cob.parcelas_sem_juros) || 1);
          nParcelas = c.parcelas; valorCobrado = c.total; taxaHon = c.taxa;
          if (c.taxa > 0) externalReference = `cobranca_avulsa|${cob.id}|taxa:${c.taxa.toFixed(2)}`;
        }
        // Cobrança pendente de clique anterior (outro meio/parcelas) é cancelada antes da nova.
        // Inclui a referência de CADA faixa de parcelas: trocar 3x por 10x não pode deixar o parcelamento antigo vivo.
        const maxPI = Math.min(Number(cob.parcelas_max) || 12, 12);
        const refsParcelas = Array.from({ length: Math.max(0, maxPI - 1) }, (_, i) => cartaoAsaasComTaxa(saldo, i + 2, Number(cob.parcelas_sem_juros) || 1).taxa)
          .filter((t) => t > 0).map((t) => `cobranca_avulsa|${cob.id}|taxa:${t.toFixed(2)}`);
        refsIrmas = [...new Set([`cobranca_avulsa|${cob.id}`, externalReference, ...refsParcelas])];
        nfFallback = cob.dados_nf || null;
      } else {
        return res.status(400).json({ error: 'proposito inválido para fallback (honorario_exito ou cobranca_avulsa)' });
      }

      // O Asaas EXIGE cpfCnpj pra criar a cobrança. Tenta o cadastro do arrematante primeiro
      // (quando há um, ex.: honorário); a tela também pode enviar o CPF direto — cliente sem
      // verificação de identidade não tem CPF cadastrado, e sem este fallback o link nunca
      // conseguiria cobrar dele (achado real, 17/09).
      // QUEM PAGA MANDA (30/09, pedido do dono): o honorário pode ser pago por outra pessoa ou por
      // uma EMPRESA — o documento digitado (CPF ou CNPJ) vence o cadastro do assessorado. Antes o
      // CPF do cadastro tinha prioridade: um terceiro pagando geraria o boleto no nome do assessorado.
      // O cadastro só entra quando a tela não mandou documento nenhum.
      if (!(end.cep && end.logradouro && end.numero && end.bairro && end.cidade && end.uf) && nfFallback?.cep) {
        end = { cep: nfFallback.cep, logradouro: nfFallback.logradouro, numero: nfFallback.numero, complemento: nfFallback.complemento, bairro: nfFallback.bairro, cidade: nfFallback.cidade, uf: nfFallback.uf };
      }
      const enderecoOk = !!(end.cep && end.logradouro && end.numero && end.bairro && end.cidade && end.uf);
      if (!enderecoOk) return res.status(400).json({ error: 'endereco_necessario', mensagem: 'Informe o endereço completo (CEP, logradouro, número, bairro, cidade e UF) para gerar a cobrança.' });
      const cpfCadastro = arrematanteId ? await cpfAutenticado(arrematanteId, null) : null;
      const docPagador = validarDocumento(docBody || cpfBody) || validarDocumento(nfFallback?.doc) || (cpfCadastro && validarCPF(cpfCadastro) ? { tipo: 'CPF', numero: cpfCadastro } : null);
      if (!docPagador) return res.status(400).json({ error: 'cpf_necessario', mensagem: 'Informe um CPF ou CNPJ válido de quem vai pagar — o Asaas exige pra gerar a cobrança.' });
      const cpf = docPagador.numero; // CPF ou CNPJ — o Asaas aceita os dois em cpfCnpj
      const pagadorEhTitular = !!cpfCadastro && cpf === cpfCadastro;

      // 18/09, pedido do dono: quem paga tem o cadastro atualizado com o que digitou aqui,
      // pra não precisar redigitar em cobranças futuras. `honorario_exito` já sabe o
      // arrematante_id; `cobranca_avulsa` não tem esse vínculo na tabela (é uma cobrança
      // por e-mail, pode nem ter conta) — tenta achar a conta pelo e-mail, best-effort.
      // Terceiro pagando o honorário: NÃO grava o endereço/documento dele no cadastro do assessorado.
      let perfilAlvoId = arrematanteId ? (pagadorEhTitular ? arrematanteId : null) : null;
      if (!perfilAlvoId && !arrematanteId && docPagador.tipo === 'CPF') {
        try {
          const adminRes = await fetch(`${SB}/auth/v1/admin/users?email=${encodeURIComponent(email)}`, {
            headers: { apikey: SVC, Authorization: `Bearer ${SVC}` }, signal: AbortSignal.timeout(8000),
          });
          if (adminRes.ok) {
            const adminData = await adminRes.json().catch(() => null);
            perfilAlvoId = adminData?.users?.[0]?.id || null;
          }
        } catch { /* padrao-ok: best-effort — sem conta encontrada, só não atualiza cadastro; a cobrança segue */ }
      }
      if (perfilAlvoId) {
        try {
          const enderecoFmt = [
            [end.logradouro, end.numero].filter(Boolean).join(', '),
            end.complemento, end.bairro,
            [end.cidade, end.uf].filter(Boolean).join(' - '),
            end.cep ? `CEP ${end.cep}` : '',
          ].filter(Boolean).join(' · ');
          const [cpf_hash, cpf_enc] = cpfCriptoAtivo() ? await Promise.all([hashCpf(cpf), encryptCpf(cpf)]) : [null, null];
          const patchRes = await fetch(`${SB}/rest/v1/perfis?id=eq.${encodeURIComponent(perfilAlvoId)}`, {
            method: 'PATCH',
            headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
            body: JSON.stringify({
              endereco: enderecoFmt || null, endereco_cep: end.cep || null, endereco_logradouro: end.logradouro || null,
              endereco_numero: end.numero || null, endereco_complemento: end.complemento || null, endereco_bairro: end.bairro || null,
              endereco_cidade: end.cidade || null, endereco_uf: end.uf || null,
              ...(cpfCadastro ? {} : { cpf: null, cpf_hash, cpf_enc }), // não sobrescreve CPF já cadastrado antes (cpfCadastro veio de lá)
            }),
          });
          if (!patchRes.ok) console.error('[asaas fallback] atualizar cadastro falhou:', patchRes.status, await patchRes.text().catch(() => ''));
        } catch (e) { console.error('[asaas fallback] atualizar cadastro:', e?.message || e); } // padrao-ok: best-effort — não pode travar a cobrança por falha de atualização de cadastro
      }

      // Endereço no CUSTOMER do Asaas, não só no nosso `perfis` (achado 21/09, mesma
      // investigação da antecipação negada do Marcos): o form logo acima EXIGE endereço
      // completo ("dados pra emissão de NF" — comentário de 18/09) e ele era salvo só no
      // nosso banco — nunca ia pro Asaas. Item da checklist deles pra liberar antecipação,
      // "dados do pagador completos", cobra isso do CUSTOMER de lá, não do nosso cadastro.
      const enderecoAsaas = {
        postalCode: end.cep || undefined,
        address: end.logradouro || undefined,
        addressNumber: end.numero || undefined,
        complement: end.complemento || undefined,
        province: end.bairro || undefined,
      };
      // Cliente do Asaas pelo DOCUMENTO de quem paga (30/09), não pelo e-mail: o mesmo e-mail pode ser
      // de quem repassou o link, e o boleto sairia em nome da pessoa errada.
      const searchRes = await fetch(`${ASAAS_URL}/customers?cpfCnpj=${encodeURIComponent(cpf)}`, { headers: { 'access_token': API_KEY } });
      if (!searchRes.ok) throw new Error(`asaas_customer_search_${searchRes.status}`);
      const searchData = await searchRes.json();
      const existente = searchData.data?.[0];
      let customerId = existente?.id;
      if (!customerId) {
        const customer = await asaasPost('/customers', { name: nome || email, email, cpfCnpj: cpf, ...enderecoAsaas });
        customerId = customer.id;
      } else if (!existente.cpfCnpj || !existente.postalCode) {
        // Cliente já existia no Asaas sem CPF e/ou sem endereço (ex.: cadastro antigo, ou o
        // customer criado numa tentativa anterior a esta cobrança exigir os campos) — sem
        // atualizar, o Asaas segue recusando/desqualificando a cobrança pra sempre, mesmo
        // com os dados certos vindo agora.
        await asaasPut(`/customers/${customerId}`, { cpfCnpj: cpf, ...enderecoAsaas });
      }
      // UMA COBRANÇA VÁLIDA POR HONORÁRIO (revisão 30/09): cada clique em "Gerar boleto" criava um
      // boleto NOVO; com dois pagos, o webhook ignora o segundo (`honorario_ja_pago`) e o dinheiro
      // entra sem baixa nem alerta. Pendente idêntica (mesmo meio, pagador e valor) é REAPROVEITADA;
      // qualquer outra pendente deste honorário (outro meio, outro pagador, saldo mudou) é CANCELADA
      // antes de emitir a nova. Falha na busca TRAVA a emissão: "não consegui ver" ≠ "não existe".
      // Cartão digitado na nossa tela (13/12): cobra na criação. Com cartão, nada de reaproveitar pendente
      // (ela não foi paga): a anterior é cancelada abaixo e a nova nasce já cobrada.
      let cartaoFallback = null;
      if (billingType === 'CREDIT_CARD') {
        const lido = await cartaoDoCorpo({ body, cpf, email, userId: null, ip });
        if (responderCartao(res, lido)) return;
        cartaoFallback = lido.campos;
      }
      if (refsIrmas.length) {
        for (const ref of refsIrmas) {
          const pend = await asaasGet(`/payments?externalReference=${encodeURIComponent(ref)}&status=PENDING&limit=20`);
          const parcelamentosCancelados = new Set();
          for (const p of pend.data || []) {
            const igual = !cartaoFallback && ref === externalReference && p.customer === customerId && p.billingType === billingType
              && !p.installment && nParcelas === 1
              && Math.abs(Number(p.value) - Number(valorCobrado ?? saldo)) < 0.01;
            if (igual) {
              let linha = null;
              if (billingType === 'BOLETO') {
                try { linha = (await asaasGet(`/payments/${p.id}/identificationField`))?.identificationField || null; }
                catch (e) { console.error('[asaas fallback] linha digitável (reuso):', e?.message || e); }
              }
              auditLog({ acao: 'asaas_cobranca_fallback_reuso', user_id: null, ip, detalhes: { proposito: propFallback, arrematacao_id, paymentId: p.id }, sucesso: true });
              return res.status(200).json({
                linkPagamento: billingType === 'BOLETO' ? (p.bankSlipUrl || p.invoiceUrl) : (p.invoiceUrl || p.bankSlipUrl),
                paymentId: p.id, valor: Number(p.value), honorario: saldo, taxa: taxaHon, billingType, linhaDigitavel: linha, vencimento: p.dueDate || null, reaproveitado: true,
              });
            }
            // Parcela de cartão: cancela o PARCELAMENTO inteiro (uma vez), não só a parcela.
            if (p.installment) {
              if (parcelamentosCancelados.has(p.installment)) continue;
              parcelamentosCancelados.add(p.installment);
              await asaasDelete(`/installments/${p.installment}`);
            } else await asaasDelete(`/payments/${p.id}`);
            auditLog({ acao: 'asaas_cobranca_fallback_cancelada', user_id: null, ip, detalhes: { arrematacao_id, cobranca_id, paymentId: p.id, installment: p.installment || undefined, motivo: 'substituida' }, sucesso: true });
          }
        }
      }
      let cobranca;
      try {
        cobranca = await asaasPost('/payments', {
          customer: customerId,
          billingType,
          ...(nParcelas > 1 ? { installmentCount: nParcelas, totalValue: valorCobrado ?? saldo } : { value: valorCobrado ?? saldo }),
          // Boleto de honorário vence em 3 dias (a regra de 12 dias é da antecipação do CARTÃO).
          dueDate: billingType === 'BOLETO' ? new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10) : vencimentoAntecipavel(),
          description: nParcelas > 1 ? `${descricao} (${nParcelas}x no cartão)`.slice(0, 250) : descricao,
          externalReference,
          ...(cartaoFallback || {}),
        });
      } catch (e) {
        if (cartaoFallback && await recusaCartao(res, e, { ip, ref: externalReference })) return;
        throw e;
      }
      // Linha digitável do boleto, para a tela oferecer "copiar" além do PDF. Falha aqui não
      // desfaz a cobrança (o PDF do boleto já tem a linha) — só não mostra o atalho.
      let linhaDigitavel = null;
      if (billingType === 'BOLETO') {
        try {
          const ld = await fetch(`${ASAAS_URL}/payments/${cobranca.id}/identificationField`, { headers: { access_token: API_KEY }, signal: AbortSignal.timeout(10000) });
          if (ld.ok) linhaDigitavel = (await ld.json().catch(() => ({})))?.identificationField || null;
          else console.error('[asaas fallback] linha digitável: HTTP', ld.status);
        } catch (e) { console.error('[asaas fallback] linha digitável:', e?.message || e); }
      }
      auditLog({ acao: 'asaas_cobranca_fallback', user_id: null, ip, detalhes: { proposito: propFallback, arrematacao_id, cobranca_id, saldo, billingType, parcelas: nParcelas, taxa: taxaHon, customerId }, sucesso: true });
      return res.status(200).json({
        linkPagamento: billingType === 'BOLETO' ? (cobranca.bankSlipUrl || cobranca.invoiceUrl) : (cobranca.invoiceUrl || cobranca.bankSlipUrl),
        paymentId: cobranca.id, valor: valorCobrado ?? saldo, honorario: saldo, taxa: taxaHon, billingType, parcelas: nParcelas, linhaDigitavel, vencimento: cobranca.dueDate || null,
        pago: cartaoFallback ? ['CONFIRMED', 'RECEIVED'].includes(cobranca.status) : undefined,
      });
    }

    // ── Pagar NA NOSSA TELA uma fatura já criada (13/12, dono: nada de página externa para pagar) ──
    // Cartão digitado (payWithCreditCard) ou PIX (QR e copia-e-cola mostrados no BidPro). Só fatura de cliente
    // Asaas com o MESMO e-mail da conta logada: ninguém paga nem lê a fatura de outro por aqui.
    if (action === 'pagar_fatura_na_tela') {
      const pid = String(body.paymentId || '');
      if (!/^pay_[A-Za-z0-9]+$/.test(pid)) return res.status(400).json({ error: 'fatura_invalida' });
      const pg = await asaasGet(`/payments/${pid}`);
      const cli = pg?.customer ? await asaasGet(`/customers/${pg.customer}`) : null;
      if (!cli || String(cli.email || '').toLowerCase() !== String(authUser.email || '').toLowerCase()) {
        auditLog({ acao: 'fatura_de_outro', user_id: authUser.id, ip, detalhes: { pid }, sucesso: false });
        return res.status(403).json({ error: 'Esta cobrança não é da sua conta.' });
      }
      if (['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].includes(pg.status)) return res.status(200).json({ pago: true });
      if (!['PENDING', 'OVERDUE'].includes(pg.status)) return res.status(409).json({ error: 'Esta cobrança não está mais aberta. Gere o pagamento de novo.' });
      if (body.meio === 'pix') {
        const q = await asaasGet(`/payments/${pid}/pixQrCode`);
        if (!q?.payload) throw new Error('pix_indisponivel');
        return res.status(200).json({ pix: { imagem: q.encodedImage || null, copiaCola: q.payload, expira: q.expirationDate || null } });
      }
      const cpfPg = await cpfAutenticado(authUser.id, body.cpf);
      const lido = await cartaoDoCorpo({ body, cpf: cpfPg, email: authUser.email, userId: authUser.id, ip });
      if (responderCartao(res, lido)) return;
      if (!lido.campos) return res.status(400).json({ error: 'Informe os dados do cartão.' });
      try {
        const r = await asaasPost(`/payments/${pid}/payWithCreditCard`, lido.campos);
        auditLog({ acao: 'fatura_paga_na_tela', user_id: authUser.id, ip, detalhes: { pid, status: r?.status }, sucesso: true });
        return res.status(200).json({ pago: ['CONFIRMED', 'RECEIVED'].includes(r?.status), statusCartao: r?.status || null });
      } catch (e) {
        if (await recusaCartao(res, e, { userId: authUser.id, ip, ref: pid })) return;
        throw e;
      }
    }

    const PLANOS = await getPlanosConfig();

    if (action === 'criar_assinatura') {
      const { nome, email, plano } = body;
      if (!PLANOS[plano]) return res.status(400).json({ error: 'Plano inválido' });
      // GATE "1 assessoria por vez" no SERVIDOR (mesma regra do mp.js / assessoria-status).
      if (/^assessorado/.test(String(plano || '')) && authUser?.id) {
        try {
          const rp = await fetch(`${process.env.VITE_SUPABASE_URL}/rest/v1/perfis?id=eq.${authUser.id}&select=role`, { headers: { apikey: process.env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY}` } });
          const [pr] = rp.ok ? await rp.json() : [];
          const gate = await podeContratarAssessoria({ userId: authUser.id, email: authUser.email || email, role: pr?.role || null });
          if (!gate.podeContratar) return res.status(409).json({ error: 'assessoria_bloqueada', motivo: gate.motivo });
        } catch { /* falha na checagem não deve travar pagamento legítimo (fail-open de infra) */ }
      }
      const cpf = await cpfAutenticado(authUser?.id, body.cpf);

      // 1. Cria ou recupera customer
      const searchRes = await fetch(`${ASAAS_URL}/customers?email=${encodeURIComponent(email)}`, {
        headers: { 'access_token': API_KEY },
      });
      // Sem checar .ok, um 4xx/5xx transitório na busca daria data vazio → o código criaria
      // um customer DUPLICADO no Asaas em vez de reusar o existente. Falha de busca ≠ inexistência.
      if (!searchRes.ok) throw new Error(`asaas_customer_search_${searchRes.status}`);
      const searchData = await searchRes.json();

      let customerId;
      if (searchData.data?.length > 0) {
        customerId = searchData.data[0].id;
      } else {
        const customer = await asaasPost('/customers', {
          name: nome,
          email,
          cpfCnpj: cpf?.replace(/\D/g, '') || undefined,
        });
        customerId = customer.id;
      }

      // 2. Cria cobrança — avulsa (à vista) ou assinatura recorrente
      const info = PLANOS[plano];
      let linkPagamento, subscriptionId, primeiraId = null, statusPrimeira = null;
      // Cartão digitado na nossa tela (13/12, dono): a assinatura nasce com o cartão e o Asaas cobra a 1ª na hora;
      // as seguintes saem do mesmo cartão. Sem cartão, a tela paga a 1ª fatura por PIX (pagar_fatura_na_tela).
      const lidoCartao = await cartaoDoCorpo({ body, cpf, email, userId: authUser?.id, ip });
      if (responderCartao(res, lidoCartao)) return;
      const cartaoPlano = lidoCartao.campos;

      let cobranca;
      if (info.avulso) {
        // Pagamento único — sem renovação automática
        try {
          cobranca = await asaasPost('/payments', {
            customer: customerId,
            billingType: cartaoPlano ? 'CREDIT_CARD' : 'UNDEFINED',
            value: info.valor,
            dueDate: vencimentoAntecipavel(),
            description: info.nome,
            ...(cartaoPlano || {}),
          });
        } catch (e) {
          if (cartaoPlano && await recusaCartao(res, e, { userId: authUser?.id, ip, ref: plano })) return;
          throw e;
        }
        linkPagamento = cobranca.invoiceUrl || cobranca.bankSlipUrl;
        primeiraId = cobranca.id; statusPrimeira = cobranca.status;
      } else {
        // Assinatura recorrente. Clique duplo, ou nova tentativa depois de a leitura da fatura falhar, criava uma
        // SEGUNDA assinatura viva (#630): reaproveita a do mesmo cliente e plano que ainda não teve pagamento.
        const refAssin = authUser?.id ? `${authUser.id}|${plano}` : null;
        let subscription = null;
        if (refAssin) {
          const exist = await asaasGet(`/subscriptions?customer=${encodeURIComponent(customerId)}&externalReference=${encodeURIComponent(refAssin)}&status=ACTIVE&limit=10`);
          for (const sub of exist.data || []) {
            if (sub.deleted || sub.externalReference !== refAssin) continue;
            const pg = await asaasGet(`/subscriptions/${sub.id}/payments`);
            const pagos = (pg.data || []).some(p => ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH'].includes(p.status));
            if (!pagos) {
              // Com cartão, a sem pagamento é trocada por uma nova já com o cartão (senão ficariam duas vivas).
              if (cartaoPlano) await asaasDelete(`/subscriptions/${sub.id}`);
              else { subscription = sub; break; }
            }
          }
        }
        if (!subscription && cartaoPlano) {
          try {
            subscription = await asaasPost('/subscriptions', {
              customer: customerId, billingType: 'CREDIT_CARD', value: info.valor,
              nextDueDate: new Date().toISOString().split('T')[0], cycle: info.ciclo, description: info.nome,
              maxPayments: info.maxPayments || undefined,
              externalReference: authUser?.id ? `${authUser.id}|${plano}` : undefined,
              ...cartaoPlano,
            });
          } catch (e) {
            if (await recusaCartao(res, e, { userId: authUser?.id, ip, ref: plano })) return;
            throw e;
          }
        }
        if (!subscription) subscription = await asaasPost('/subscriptions', {
          customer: customerId,
          // MENSAL SÓ NO CARTÃO (21/10, dono: "no mensal ideal ser cartão apenas") — boleto/PIX todo mês vira
          // inadimplência por esquecimento. O anual segue aberto (PIX à vista, boleto ou cartão).
          billingType: info.ciclo === 'MONTHLY' ? 'CREDIT_CARD' : 'UNDEFINED',
          value: info.valor,
          nextDueDate: new Date().toISOString().split('T')[0],
          cycle: info.ciclo,
          description: info.nome,
          maxPayments: info.maxPayments || undefined,
          // `uid|plano` (20/10): o webhook identifica o plano pela referência, não pelo valor — 99,90 do
          // Combo é também o Pro legado no mapearPlano, e 29,90 de Veículos não mapeia nada.
          externalReference: authUser?.id ? `${authUser.id}|${plano}` : undefined,
        });
        subscriptionId = subscription.id;

        const invoices = await asaasGet(`/subscriptions/${subscription.id}/payments`);
        const primeiraFatura = (invoices.data || []).find(p => ['PENDING', 'OVERDUE'].includes(p.status)) || invoices.data?.[0];
        linkPagamento = primeiraFatura?.invoiceUrl || primeiraFatura?.bankSlipUrl || null;
        primeiraId = primeiraFatura?.id || null; statusPrimeira = primeiraFatura?.status || null;
      }

      auditLog({ acao: 'assinatura_criada', user_id: authUser?.id, ip, detalhes: { plano, customerId, subscriptionId, avulso: !!info.avulso }, sucesso: true });
      return res.status(200).json({
        subscriptionId,
        paymentId: info.avulso ? cobranca?.id : undefined,
        customerId,
        linkPagamento,
        avulso: !!info.avulso,
        primeiraId,
        mensal: info.ciclo === 'MONTHLY',
        pago: cartaoPlano ? ['CONFIRMED', 'RECEIVED'].includes(statusPrimeira) : undefined,
        statusCartao: cartaoPlano ? statusPrimeira : undefined,
      });
    }

    // ── Compra AVULSA de produto (ebook/curso) — pagamento ÚNICO hospedado no Asaas ──
    // Fluxo do dono: parceiro vende o produto individual (link ?ref=CÓDIGO). O comprador
    // ganha só o PRODUTO (sem assinar). A cobrança leva externalReference = compras_produtos.id
    // p/ o webhook casar e ativar (confirmar_compra_produto) + creditar comissão do parceiro.
    if (action === 'criar_cobranca_avulsa') {
      const { produto_tipo, produto_id, ref, nome, email } = body;
      if (!['ebook', 'curso'].includes(produto_tipo) || !produto_id) {
        return res.status(400).json({ error: 'Produto inválido' });
      }
      const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
      const SVC = process.env.SUPABASE_SERVICE_KEY;
      // 1) Inicia a compra (valida ativo+pago, barra quem já tem acesso, grava parceiro/%, cria 'pendente')
      const iniRes = await fetch(`${SB}/rest/v1/rpc/comprar_produto_iniciar`, {
        method: 'POST',
        headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' },
        // Order bump: a tela manda QUAIS extras; a RPC valida e precifica cada um pelo cadastro.
        body: JSON.stringify({ p_user_id: authUser.id, p_produto_tipo: produto_tipo, p_produto_id: produto_id, p_ref: ref || null, p_extras: Array.isArray(body.extras) ? body.extras : [] }),
      });
      const ini = iniRes.ok ? await iniRes.json() : null;
      if (!ini?.ok) return res.status(400).json({ error: ini?.erro || 'nao_iniciado' });
      if (ini.ja_tem) return res.status(200).json({ ja_tem: true });
      // Origem desta compra + InitiateCheckout ao conjunto de dados da campanha do produto (13/12). Nunca lança.
      await iniciarCheckoutMeta({ req, atrib: body.atrib, compraId: ini.compra_id, userId: authUser.id, email: authUser.email || email, produtoTipo: produto_tipo, produtoId: produto_id, valor: ini.valor });

      // 2) Customer Asaas (reusa por email; falha de busca ≠ inexistência)
      const cpf = await cpfAutenticado(authUser.id, body.cpf);
      // E-mail da CONTA, não o do corpo (05/12): com o do corpo, alguém logado poderia mirar o cliente
      // Asaas de outra pessoa — e o ramo do boleto grava CPF no cliente achado.
      const emailCliente = authUser.email || email;
      const searchRes = await fetch(`${ASAAS_URL}/customers?email=${encodeURIComponent(emailCliente)}`, { headers: { 'access_token': API_KEY } });
      if (!searchRes.ok) throw new Error(`asaas_customer_search_${searchRes.status}`);
      const searchData = await searchRes.json();
      let customerId = searchData.data?.[0]?.id;
      if (!customerId) {
        const customer = await asaasPost('/customers', { name: nome || emailCliente, email: emailCliente, cpfCnpj: cpf?.replace(/\D/g, '') || undefined });
        customerId = customer.id;
      }

      // 3) Forma de pagamento escolhida NA NOSSA TELA (05/12, PPA7D). Só vale para curso com
      // `cartao_parcelas` no cadastro; o preço do cartão sai daqui (servidor), nunca da tela.
      //   boleto → BOLETO à vista pelo preço da compra; a tela mostra linha digitável + PDF.
      //   pix    → PIX à vista (22/12, PPA7D); a tela mostra o QR Code e o copia e cola.
      //   cartao → CREDIT_CARD em 1..cartao_parcelas vezes (escolha da pessoa), juro repassado pela taxa do máximo.
      // Sem `meio` (ou produto sem a configuração) segue o fluxo de sempre: fatura UNDEFINED.
      // 13/12 (dono: nenhum pagamento sai para página externa): produto SEM parcelamento também escolhe o meio na
      // nossa tela — cartão à vista (1x, sem acréscimo) ou boleto.
      let meio = null, parcelas = 0, totalCartao = null;
      if (['boleto', 'cartao', 'pix'].includes(body.meio)) {
        let cfg = null;
        if (produto_tipo === 'curso') {
          const cr = await fetch(`${SB}/rest/v1/cursos_admin?id=eq.${encodeURIComponent(produto_id)}&select=cartao_parcelas,cartao_acrescimo_pct`,
            { headers: { apikey: SVC, Authorization: `Bearer ${SVC}` } });
          if (!cr.ok) throw new Error(`cursos_admin_${cr.status}`);   // não conseguir ler ≠ produto sem parcelamento
          [cfg] = await cr.json();
        }
        // 18/12 (dono): a pessoa escolhe de 1x até `cartao_parcelas`; sem escolha, o máximo (comportamento anterior).
        const c = cartaoCursoParcelado(ini.valor, body.parcelas, Number(cfg?.cartao_parcelas) || 1, cfg?.cartao_acrescimo_pct);
        parcelas = c.parcelas;
        meio = body.meio;
        totalCartao = c.total;
      }
      if (meio === 'boleto' || meio === 'pix') {
        // Boleto e Pix exigem CPF no cliente do Asaas. Cliente antigo achado pelo e-mail pode não ter.
        const cpfLimpo = cpf?.replace(/\D/g, '') || '';
        if (!cpfLimpo) return res.status(400).json({ error: 'cpf_necessario' });
        const atual = searchData.data?.[0];
        if (atual && !atual.cpfCnpj) await asaasPut(`/customers/${customerId}`, { cpfCnpj: cpfLimpo });
      }

      // Cartão digitado na nossa tela: cobra na hora, sem passar pela fatura do Asaas. Sem `cartao` no corpo
      // (página completa), segue a fatura de sempre. Freio por IP contra teste de cartão em massa.
      let cartaoCampos = null;
      if (meio === 'cartao') {
        const lido = await cartaoDoCorpo({ body, cpf, email: emailCliente, userId: authUser.id, ip });
        if (responderCartao(res, lido)) return;
        cartaoCampos = lido.campos;
      }

      // Clique repetido (ou troca boleto→cartão) reaproveita a mesma compra pendente; a cobrança
      // anterior ainda aberta é CANCELADA antes de criar a nova — senão o cliente poderia pagar
      // as duas e o webhook só ativaria uma (a outra seria dinheiro a devolver na mão).
      // 13/12 (bug bounty): vale também para a fatura UNDEFINED (sem `meio`). Antes só o fluxo com meio cancelava;
      // cada clique no fluxo sem meio deixava mais uma fatura viva da mesma compra, e o Asaas lembrava o cliente de todas.
      {
        const pend = await asaasGet(`/payments?externalReference=${encodeURIComponent(ini.compra_id)}&status=PENDING&limit=50`);
        const parcelamentos = new Set();
        for (const p of pend.data || []) {
          if (p.installment) parcelamentos.add(p.installment);
          else await asaasDelete(`/payments/${p.id}`);
        }
        for (const inst of parcelamentos) await asaasDelete(`/installments/${inst}`);
      }

      // SPLIT (05/12 indicação direta; 11/12 coprodução acima do mínimo do mês). Quem decide é o banco:
      // carteira validada + teto do mês (indicação) e acumulado do mês × mínimo (coprodução).
      // Base = min(líquido pela tarifa PADRÃO do Asaas, preço) — a mesma conta que o webhook grava em
      // valor_liquido e o banco usa no lançamento. Valor FIXO: % do Asaas incidiria sobre o líquido REAL.
      // Não conseguir decidir = sem split: a comissão cai no saldo e sai no dia 10. Nunca bloqueia a venda.
      let splitInfo = null, coprodInfo = null, redeInfo = [], baseSplit = null;
      const rpcSvc = (fn, args) => fetch(`${SB}/rest/v1/rpc/${fn}`, {
        method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
      });
      if (meio) {
        const bruto = meio === 'cartao' ? Number(totalCartao) : Number(ini.valor);
        const lr = await rpcSvc('liquido_padrao_asaas', { p_bruto: bruto, p_meio: meio, p_parcelas: meio === 'cartao' ? parcelas : 1 });
        const liq = lr.ok ? Number(await lr.json().catch(() => NaN)) : NaN;
        if (!(liq > 0)) console.error('[asaas produto] liquido_padrao_asaas falhou, vendendo sem split:', lr.status);
        else baseSplit = Math.round(Math.min(liq, Number(ini.valor)) * 100) / 100;
      }
      if (baseSplit) {
        const sr = await rpcSvc('split_para_compra', { p_compra_id: ini.compra_id });
        splitInfo = sr.ok ? await sr.json().catch(() => null) : null;
        if (!sr.ok) console.error('[asaas produto] split_para_compra HTTP', sr.status);
        const cr = await rpcSvc('coproducao_split_previsto', { p_compra_id: ini.compra_id, p_base: baseSplit });
        coprodInfo = cr.ok ? await cr.json().catch(() => null) : null;
        if (!cr.ok) console.error('[asaas produto] coproducao_split_previsto HTTP', cr.status);
        // Rede (níveis + bônus infinito de curso), 11/12: quem tem carteira recebe na compensação.
        const rr = await rpcSvc('rede_split_previsto', { p_compra_id: ini.compra_id, p_base: baseSplit });
        const redeLida = rr.ok ? await rr.json().catch(() => null) : null;
        if (!rr.ok) console.error('[asaas produto] rede_split_previsto HTTP', rr.status);
        redeInfo = Array.isArray(redeLida) ? redeLida : [];
      }
      const parcelado = meio === 'cartao' && parcelas > 1;
      const itemSplit = (walletId, valor) => ({ walletId, ...(parcelado ? { totalFixedValue: valor } : { fixedValue: valor }) });
      const valorIndicacao = splitInfo?.ok && splitInfo.wallet_id ? Math.round(baseSplit * Number(splitInfo.pct)) / 100 : 0;
      const valorCoprod = coprodInfo?.ok && coprodInfo.wallet_id ? Math.round(Number(coprodInfo.valor) * 100) / 100 : 0;
      // Cada parte do split é independente: se o Asaas recusar a carteira de uma, as outras seguem.
      let partes = [
        ...(valorIndicacao > 0 ? [{ tipo: 'indicacao', item: itemSplit(splitInfo.wallet_id, valorIndicacao) }] : []),
        ...(valorCoprod > 0 ? [{ tipo: 'coprod', item: itemSplit(coprodInfo.wallet_id, valorCoprod) }] : []),
      ];
      // Carteira que já está no split por outro motivo fica com a parte da rede no saldo (dia 10):
      // duas linhas para a mesma carteira complicariam o acerto e o Asaas pode recusá-las.
      const jaNoSplit = new Set(partes.map(x => x.item.walletId));
      for (const r of redeInfo) {
        const v = Math.round(Number(r?.valor) * 100) / 100;
        if (!(v > 0) || !r?.wallet_id || jaNoSplit.has(r.wallet_id)) continue;
        jaNoSplit.add(r.wallet_id);
        partes.push({ tipo: 'rede', user_id: r.user_id, valor: v, item: itemSplit(r.wallet_id, v) });
      }
      // A compra registra o que ESTA cobrança levou por split (o webhook lança cada comissão como repassada).
      const marcarSplit = async () => {
        const ind = partes.some(x => x.tipo === 'indicacao');
        const cop = partes.find(x => x.tipo === 'coprod');
        const r = await fetch(`${SB}/rest/v1/compras_produtos?id=eq.${encodeURIComponent(ini.compra_id)}&status=eq.pendente`, {
          method: 'PATCH', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
          body: JSON.stringify({
            split_wallet_id: ind ? splitInfo.wallet_id : null, split_pct: ind ? Number(splitInfo.pct) : null,
            split_coprod_valor: cop ? valorCoprod : null,
            split_rede: partes.filter(x => x.tipo === 'rede').map(x => ({ user_id: x.user_id, wallet_id: x.item.walletId, valor: x.valor })),
          }),
        });
        const linhas = r.ok ? await r.json().catch(() => []) : [];
        if (!r.ok || !linhas.length) throw new Error(`marcar_split_${r.status}`);
      };

      const descricao = String(ini.titulo || 'Produto BidPro').slice(0, 120);
      const corpoCobranca = (comSplit) => (meio === 'boleto' || meio === 'pix')
        ? {
            customer: customerId, billingType: meio === 'pix' ? 'PIX' : 'BOLETO', value: Number(ini.valor),
            dueDate: new Date(Date.now() + 3 * 86400e3).toISOString().slice(0, 10),   // à vista: 3 dias
            description: descricao, externalReference: ini.compra_id, ...(comSplit ? { split: partes.map(x => x.item) } : {}),
          }
        : meio === 'cartao'
          ? {
              customer: customerId, billingType: 'CREDIT_CARD',
              ...(parcelas > 1 ? { installmentCount: parcelas, totalValue: totalCartao } : { value: totalCartao }),
              dueDate: vencimentoAntecipavel(),
              description: `${descricao} (${parcelas}x no cartão)`.slice(0, 120), externalReference: ini.compra_id,
              ...(comSplit ? { split: partes.map(x => x.item) } : {}),
              ...(cartaoCampos || {}),
            }
          : {
              customer: customerId, billingType: 'UNDEFINED', value: Number(ini.valor),
              dueDate: vencimentoAntecipavel(), description: descricao, externalReference: ini.compra_id,
            };
      // Marca ANTES de criar (o pagamento pode compensar antes de qualquer passo seguinte).
      await marcarSplit();
      let cobranca;
      // Carteira recusada pelo Asaas (inválida/inativa): tira uma parte por vez e tenta de novo; o que
      // saiu do split vai para o saldo do parceiro na confirmação. Por último, vende sem split nenhum.
      for (;;) {
        try { cobranca = await asaasPost('/payments', corpoCobranca(partes.length > 0)); break; }
        catch (e) {
          // Cartão RECUSADO (4xx que não nomeia carteira do split): devolve o motivo à tela, sem refazer — refazer
          // seria tentar cobrar o mesmo cartão de novo. A compra segue pendente; a próxima tentativa limpa o que ficou.
          const nomeiaCarteira = partes.some(x => x.item.walletId && String(e?.message || '').includes(x.item.walletId));
          if (cartaoCampos && e?.status >= 400 && e.status < 500 && !nomeiaCarteira) {
            await auditLogAte({ acao: 'cartao_recusado', user_id: authUser.id, ip, detalhes: { compra_id: ini.compra_id, codigo: e.code, motivo: String(e.message || '').slice(0, 160) }, sucesso: false });
            // compra_id + total: a tela passa sozinha para o cartão do Mercado Pago (reserva), cobrando ESTA compra.
            return res.status(402).json({ error: 'cartao_recusado', motivo: String(e.message || '').slice(0, 200), compra_id: ini.compra_id, totalCartao, parcelas });
          }
          if (!partes.length) throw e;
          // Falha TÉCNICA (não recusa): a cobrança pode ter sido criada sem resposta. Procura pela referência antes de
          // refazer, senão o cliente recebe duas cobranças. Não conseguir procurar = não refaz (não arrisca duplicar).
          if (!(e?.status >= 400 && e.status < 500)) {
            const ja = await asaasGet(`/payments?externalReference=${encodeURIComponent(ini.compra_id)}&limit=20`)
              .catch((e2) => { console.error('[asaas produto] conferir cobrança criada:', e2?.message || e2); return null; });
            if (!ja) throw e;
            const viva = (ja.data || []).find(p => !p.deleted && ['PENDING', 'CONFIRMED', 'RECEIVED'].includes(p.status));
            if (viva) { cobranca = viva; break; }
            throw e;
          }
          // Recusa: tira a parte cuja carteira o Asaas nomeou no erro; sem nome, a última.
          const msgErro = String(e?.message || '');
          let idxTirar = partes.findIndex(x => x.item.walletId && msgErro.includes(x.item.walletId));
          if (idxTirar < 0) idxTirar = partes.length - 1;
          const tirada = partes[idxTirar];
          console.error(`[asaas produto] cobrança com split recusada, refazendo sem a parte ${tirada.tipo}:`, e?.message || e);
          auditLog({ acao: 'split_recusado', user_id: authUser.id, ip, detalhes: { compra_id: ini.compra_id, parte: tirada.tipo, parceiro_id: tirada.tipo === 'coprod' ? coprodInfo?.beneficiario_id : tirada.tipo === 'rede' ? tirada.user_id : splitInfo?.parceiro_id, erro: String(e?.message || e).slice(0, 200) }, sucesso: false });
          partes = partes.filter((_, i) => i !== idxTirar);
          await marcarSplit();
        }
      }

      // Linha digitável: falha aqui não desfaz o boleto (o PDF já tem a linha), só some o atalho de copiar.
      let linhaDigitavel = null;
      if (meio === 'boleto') {
        try { linhaDigitavel = (await asaasGet(`/payments/${cobranca.id}/identificationField`))?.identificationField || null; }
        catch (e) { console.error('[asaas produto] linha digitável:', e?.message || e); }
      }
      // QR do Pix: falha aqui não desfaz a cobrança (a fatura do Asaas também mostra o QR); a tela cai no link.
      let pix = null;
      if (meio === 'pix') {
        try {
          const q = await asaasGet(`/payments/${cobranca.id}/pixQrCode`);
          if (q?.payload) pix = { imagem: q.encodedImage || null, copiaCola: q.payload, expira: q.expirationDate || null };
          else console.error('[asaas produto] QR do Pix sem payload:', cobranca.id);
        } catch (e) { console.error('[asaas produto] QR do Pix:', e?.message || e); }
      }
      await auditLogAte({ acao: 'compra_produto_iniciada', user_id: authUser.id, ip, detalhes: { produto_tipo, produto_id, compra_id: ini.compra_id, customerId, meio, parcelas: meio === 'cartao' ? parcelas : undefined, split: partes.map(x => x.tipo), split_motivo: splitInfo?.ok ? undefined : splitInfo?.motivo, coprod_motivo: coprodInfo?.ok ? undefined : coprodInfo?.motivo }, sucesso: true });
      return res.status(200).json({
        linkPagamento: meio === 'boleto' ? (cobranca.bankSlipUrl || cobranca.invoiceUrl) : (cobranca.invoiceUrl || cobranca.bankSlipUrl),
        paymentId: cobranca.id, compra_id: ini.compra_id, valor: ini.valor, meio,
        pix, linhaDigitavel, vencimento: meio === 'boleto' ? (cobranca.dueDate || null) : undefined,
        totalCartao: meio === 'cartao' ? totalCartao : undefined, parcelas: meio === 'cartao' ? parcelas : undefined,
        // Cartão digitado: CONFIRMED/RECEIVED = aprovado agora (o webhook libera o acesso e manda o e-mail).
        pago: cartaoCampos ? ['CONFIRMED', 'RECEIVED'].includes(cobranca.status) : undefined,
        statusCartao: cartaoCampos ? cobranca.status : undefined,
      });
    }

    // ── Carteira Asaas do parceiro (11/12, dono) ──
    // modo 'informar': o parceiro já tem conta e digita o walletId.
    // modo 'criar_conta': o servidor cria a subconta no Asaas e grava o walletId devolvido.
    // Só o PRIMEIRO cadastro é do parceiro; trocar é pela equipe (conta invadida não redireciona repasse).
    if (action === 'parceiro_carteira') {
      const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
      const SVC = process.env.SUPABASE_SERVICE_KEY;
      const hSvc = { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' };
      const rpc = async (fn, args) => {
        const r = await fetch(`${SB}/rest/v1/rpc/${fn}`, { method: 'POST', headers: hSvc, body: JSON.stringify(args) });
        if (!r.ok) throw new Error(`${fn}_${r.status}`);   // não conseguir ler ≠ "não pode"
        return r.json();
      };
      const rlu = await checkRateLimit(`asaas-carteira:${authUser.id}`, 5, 3600_000);
      if (!rlu.ok) return rateLimitedRes(res, rlu.resetAt);

      const el = await rpc('parceiro_carteira_elegivel', { p_user: authUser.id });
      // Mesmas exigências do saque (dono, 11/12): CNPJ validado do próprio parceiro, identidade validada e termos vigentes.
      if (!el?.elegivel) {
        const falta = Array.isArray(el?.faltando) ? el.faltando.filter((f) => f !== 'papel_sem_comissao') : [];
        return res.status(403).json({ error: el?.motivo === 'papel_sem_comissao' ? 'Seu perfil ainda não recebe comissões.' : `Para receber direto na conta Asaas valem as mesmas regras do saque. Falta: ${falta.join(', ')}.`, faltando: falta });
      }
      // 13/12 (dono): o parceiro troca a própria conta (ex.: de pessoa física para a da empresa). Sem `trocar` explícito,
      // quem já tem carteira recebe o 409 de sempre: nunca troca por acidente.
      const trocar = body.trocar === true;
      if (el.ja_tem && !trocar) return res.status(409).json({ error: 'Você já tem uma conta Asaas cadastrada. Use "Trocar conta Asaas" para cadastrar outra.' });
      if (!el.ja_tem && trocar) return res.status(400).json({ error: 'Você ainda não tem conta Asaas cadastrada para trocar.' });

      let walletId = null, accountId = null, origem;
      if (body.modo === 'informar') {
        origem = 'autocadastro';
        walletId = String(body.wallet_id || '').trim().toLowerCase();
      } else if (body.modo === 'criar_conta') {
        origem = 'subconta';
        const so = (v) => String(v || '').replace(/\D/g, '');
        // A conta é SEMPRE do CNPJ validado do próprio parceiro (o CPF dele no quadro societário) — nunca de CPF nem de
        // documento vindo do corpo (dono, 11/12). Leitura falhou = não cria.
        const rp = await fetch(`${SB}/rest/v1/perfis?id=eq.${authUser.id}&select=cnpj,razao_social,pj_validada_em`, { headers: hSvc });
        if (!rp.ok) return res.status(503).json({ error: 'Não consegui ler o seu cadastro agora. Tente de novo em instantes.' });
        const [pj] = await rp.json();
        const doc = so(pj?.cnpj);
        if (!pj?.pj_validada_em || doc.length !== 14 || !validarDocumento(doc)) return res.status(400).json({ error: 'A conta Asaas é aberta no CNPJ validado da sua empresa. Valide a empresa no seu cadastro antes.' });
        const ehPJ = true;
        const conta = {
          name: String(pj.razao_social || body.nome || '').trim().slice(0, 120),
          email: authUser.email,                               // e-mail da CONTA, nunca o do corpo
          cpfCnpj: doc,
          mobilePhone: so(body.celular),
          incomeValue: Number(body.renda) || 0,
          address: String(body.endereco || '').trim().slice(0, 120),
          addressNumber: String(body.numero || '').trim().slice(0, 10),
          complement: String(body.complemento || '').trim().slice(0, 60) || undefined,
          province: String(body.bairro || '').trim().slice(0, 60),
          postalCode: so(body.cep),
          ...(ehPJ ? { companyType: ['MEI', 'LIMITED', 'INDIVIDUAL', 'ASSOCIATION'].includes(body.tipo_empresa) ? body.tipo_empresa : 'MEI' }
                   : { birthDate: /^\d{4}-\d{2}-\d{2}$/.test(String(body.nascimento || '')) ? body.nascimento : undefined }),
        };
        const faltando = ['name', 'mobilePhone', 'address', 'addressNumber', 'province', 'postalCode'].filter(k => !conta[k]);
        if (!(conta.incomeValue > 0)) faltando.push('incomeValue');
        if (!ehPJ && !conta.birthDate) faltando.push('birthDate');
        if (faltando.length) return res.status(400).json({ error: 'Preencha todos os campos obrigatórios.', faltando });
        let criada;
        try { criada = await asaasPost('/accounts', conta); }
        catch (e) {
          auditLog({ acao: 'asaas_subconta_recusada', user_id: authUser.id, ip, detalhes: { erro: String(e?.message || e).slice(0, 200) }, sucesso: false });
          return res.status(400).json({ error: `O Asaas não criou a conta: ${String(e?.message || e).slice(0, 160)}` });
        }
        // A chave de API da subconta (criada.accessToken.apiKey) NÃO é guardada: não precisamos dela.
        walletId = criada?.walletId || null;
        accountId = criada?.id || null;
        if (!walletId) {
          auditLog({ acao: 'asaas_subconta_sem_wallet', user_id: authUser.id, ip, detalhes: { account_id: accountId }, sucesso: false });
          return res.status(502).json({ error: 'A conta foi criada, mas o Asaas não devolveu a carteira. A equipe vai concluir o cadastro.' });
        }
      } else {
        return res.status(400).json({ error: 'modo inválido' });
      }

      const reg = await rpc(trocar ? 'parceiro_carteira_trocar' : 'parceiro_carteira_registrar', { p_user: authUser.id, p_wallet: walletId, p_origem: origem, p_account: accountId });
      if (!reg?.ok) {
        auditLog({ acao: 'parceiro_carteira_recusada', user_id: authUser.id, ip, detalhes: { origem, trocar, erro: reg?.erro, account_id: accountId }, sucesso: false });
        const msg = { carteira_invalida: 'O Wallet ID não tem o formato certo (ex.: 0a1b2c3d-…).', carteira_de_outro_parceiro: 'Esta carteira já está cadastrada para outro parceiro.', ja_cadastrada: 'Você já tem uma conta Asaas cadastrada.', mesma_carteira: 'Esta já é a carteira cadastrada.', sem_carteira: 'Você ainda não tem conta Asaas cadastrada para trocar.' }[reg?.erro];
        return res.status(400).json({ error: msg || 'Não foi possível cadastrar a carteira.' });
      }
      auditLog({ acao: trocar ? 'parceiro_carteira_trocada' : 'parceiro_carteira_cadastrada', user_id: authUser.id, ip, detalhes: { origem, account_id: accountId }, sucesso: true });

      // Avisos (best-effort: o cadastro já valeu). E-mail ao parceiro = alarme se não foi ele.
      const texto = `Olá,\n\nA conta Asaas que vai receber as suas comissões por split foi ${trocar ? 'TROCADA' : 'cadastrada'} no BidPro${origem === 'subconta' ? ' (conta criada agora pelo app no CNPJ da sua empresa; o Asaas vai mandar um e-mail para você definir a senha e enviar os documentos)' : ''}.\n\n${reg.ativa ? 'A partir de agora, as comissões de vendas pagas pelo Asaas caem direto nessa conta quando o pagamento compensa.' : 'A equipe vai conferir no Asaas se a carteira é do CNPJ validado da sua empresa. Assim que ela for liberada, as comissões de vendas pagas pelo Asaas passam a cair direto nessa conta.'} As que não puderem ir por split seguem no saque do dia 10.\n\nSe não foi você, responda este e-mail ou fale com o suporte imediatamente.\n\nAtenciosamente,\nBidPro Brasil`;
      enviarEmail({
        from: 'BidPro Brasil <noreply@bidprobrasil.com.br>', to: authUser.email,
        subject: trocar ? 'A conta Asaas das suas comissões foi trocada' : 'Sua conta Asaas foi cadastrada para receber comissões',
        text: texto, html: texto.split('\n\n').map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join(''),
        meta: { userId: authUser.id, tipo: 'transacional_carteira_asaas' },
      }).catch(e => console.error('[parceiro_carteira] e-mail:', e?.message || e));
      try {
        const ra = await fetch(`${SB}/rest/v1/perfis?role=eq.admin&select=id`, { headers: hSvc });
        const admins = ra.ok ? (await ra.json()).map(x => x.id) : [];
        if (!ra.ok) console.error('[parceiro_carteira] admins ilegíveis:', ra.status);
        await avisarNoCelular(admins, { title: trocar ? 'Carteira Asaas TROCADA' : 'Carteira Asaas cadastrada', body: `${authUser.email} ${trocar ? '(troca) ' : ''}${origem === 'subconta' ? 'criou conta Asaas pelo app (CNPJ validado)' : 'informou a carteira: conferir no Asaas se é do CNPJ validado e ativar'}.`, url: '/admin', tag: `carteira-${authUser.id}` });
      } catch (e) { console.error('[parceiro_carteira] push:', e?.message || e); }

      return res.status(200).json({ ok: true, origem, ativa: !!reg.ativa, trocada: trocar });
    }

    // ── Checklist do parceiro (29/12): a conta Asaas dele já emite nota? A chave só é usada aqui, nunca gravada. ──
    if (action === 'parceiro_fiscal') {
      const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
      const SVC = process.env.SUPABASE_SERVICE_KEY;
      const h = { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' };
      const rl = await checkRateLimit(`asaas-fiscal:${authUser.id}`, 10, 3600_000);
      if (!rl.ok) return rateLimitedRes(res, rl.resetAt);
      const chave = String(body.chave || '').trim();
      if (!/^\$?aact_[\w$:=+/.-]{20,400}$/i.test(chave)) return res.status(400).json({ error: 'Cole a chave de API do Asaas inteira (começa com $aact_).' });
      const ate = validadeCertificado(body.certificado_ate);
      if (!ate) return res.status(400).json({ error: 'Informe a data de validade do certificado digital (precisa estar dentro do prazo).' });
      const ler = async (q) => { const r = await fetch(`${SB}/rest/v1/${q}`, { headers: h }); if (!r.ok) throw new Error(`parceiro_fiscal leitura ${r.status}`); return (await r.json())[0]; };
      const [pf, ps] = await Promise.all([
        ler(`perfis?id=eq.${authUser.id}&select=cnpj,pj_validada_em`), ler(`parceiro_split?user_id=eq.${authUser.id}&select=wallet_id`)]);
      let conta;
      try { conta = await lerContaAsaas(chave); }
      catch (e) { if (!e.publico) throw e; return res.status(e.status).json({ error: e.message }); }
      const faltando = faltaNaConta(conta, { cnpj: pf?.pj_validada_em ? pf.cnpj : null, wallet: ps?.wallet_id });
      const g = await fetch(`${SB}/rest/v1/parceiro_asaas_fiscal?on_conflict=user_id`, {
        method: 'POST', headers: { ...h, Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ user_id: authUser.id, cnpj_conta: String(conta.comercial?.cpfCnpj || '').replace(/\D/g, '') || null, faltando, ok: !faltando.length, certificado_ate: ate, conferido_em: new Date().toISOString() }),
      });
      if (!g.ok) throw new Error(`parceiro_fiscal gravação ${g.status}`);
      auditLog({ acao: 'parceiro_fiscal_conferido', user_id: authUser.id, ip, detalhes: { ok: !faltando.length, faltando }, sucesso: true });
      return res.status(200).json({ ok: !faltando.length, faltando });
    }

    // ── Upgrade / Downgrade de plano ──
    if (action === 'gerenciar_assinatura') {
      const { email, plano } = body;
      const info = PLANOS[plano];
      if (!info || info.avulso) return res.status(400).json({ error: 'Plano inválido para gerenciamento de assinatura' });
      // Veículos/Combo (20/10) não reaproveitam a assinatura ativa: mudar só o valor dela deixaria a
      // externalReference antiga (o webhook leria Pro, sem veículos). 404 = o checkout cria uma NOVA; a
      // antiga da mesma trilha é cancelada depois do 1º pagamento (_recorrencia-unica.js).
      if (/^(veiculos|combo)/.test(plano || '')) return res.status(404).json({ error: 'Plano novo: criar assinatura própria.' });

      // Localiza customer e assinatura ativa
      const customers = await asaasGet(`/customers?email=${encodeURIComponent(email)}`);
      const customer = customers.data?.[0];
      if (!customer) return res.status(404).json({ error: 'Cliente não encontrado no Asaas. Faça a primeira assinatura.' });
      const subs = await asaasGet(`/subscriptions?customer=${customer.id}&status=ACTIVE`);
      // Só a assinatura PRINCIPAL que não é Combo (revisão 20/10): com Pro + Veículos, a 1ª ACTIVE podia ser a
      // de Veículos, e reprecificá-la deixava a referência `uid|veiculos` — o Clube nunca ativava. Combo vira
      // assinatura nova (404 abaixo), porque a referência dele forçaria role top2 sobre o preço do Clube.
      const sub = (subs.data || []).find((x) => !/^(veiculos|combo)/.test(planoDaAssinaturaAsaas(x)));
      if (!sub) return res.status(404).json({ error: 'Nenhuma assinatura ativa encontrada. Crie uma assinatura primeiro.' });

      const valorAtual = Number(sub.value) || 0;
      const valorNovo = info.valor;
      const isUpgrade = valorNovo > valorAtual;
      // #246 (20/10): DOWNGRADE não passa mais por aqui. Baixar só o valor da assinatura deixava o Clube pagando
      // o preço do Pro e continuando Clube — a cobrança seguinte entra no processarConfirmado, e a escada só sobe
      // (roleAposPagamento('clube','top2') = clube). O caminho certo é /api/agendar-plano: cancela a renovação
      // nos DOIS gateways, grava plano_agendado e preserva o acesso até o fim do período já pago.
      if (!isUpgrade) {
        return res.status(409).json({ error: 'Para descer de plano, use o agendamento da troca.', usar: 'agendar-plano' });
      }

      // Atualiza a assinatura para o novo valor/plano — só upgrade chega aqui (aplica já).
      await asaasPut(`/subscriptions/${sub.id}`, {
        value: valorNovo,
        description: info.nome,
        externalReference: authUser?.id ? `${authUser.id}|${plano}` : undefined, // o webhook lê o plano daqui
        updatePendingPayments: true,
      });

      let linkPagamento = null, paymentIdDiferenca = null;
      let cobrancaDiferenca = 0;
      if (isUpgrade) {
        // Cobra a diferença proporcional agora, mantendo o vencimento original na recorrência.
        cobrancaDiferenca = Number((valorNovo - valorAtual).toFixed(2));
        const cobranca = await asaasPost('/payments', {
          customer: customer.id,
          billingType: 'UNDEFINED',
          value: cobrancaDiferenca,
          dueDate: vencimentoAntecipavel(),
          description: `Upgrade para ${info.nome} — diferença proporcional`,
        });
        linkPagamento = cobranca.invoiceUrl || cobranca.bankSlipUrl;
        paymentIdDiferenca = cobranca.id;
      }

      return res.status(200).json({
        paymentIdDiferenca,
        tipo: isUpgrade ? 'upgrade' : 'downgrade',
        subscriptionId: sub.id,
        valorAnterior: valorAtual,
        valorNovo,
        cobrancaDiferenca,
        linkPagamento,
        proximoVencimento: sub.nextDueDate,
      });
    }

    // ── Cancelar assinatura (solicitado pelo próprio membro) ──
    if (action === 'cancelar_assinatura') {
      // 20/10: só a trilha pedida — 'veiculos' ou, por padrão, a principal (antes apagava a 1ª ACTIVE,
      // que podia ser a de Veículos). E-mail da conta logada (o do corpo já é barrado acima se divergir).
      if (!authUser?.email) return res.status(401).json({ error: 'Não autenticado' });
      const email = authUser.email;
      const trilha = body.trilha === 'veiculos' ? 'veiculos' : 'principal';

      const customers = await asaasGet(`/customers?email=${encodeURIComponent(email)}`);
      const customer = customers.data?.[0];
      if (!customer) return res.status(404).json({ error: 'Cliente não encontrado no Asaas.' });

      const subs = await asaasGet(`/subscriptions?customer=${customer.id}&status=ACTIVE`);
      const sub = (subs.data || []).find((x) => (/^veiculos/.test(planoDaAssinaturaAsaas(x)) ? 'veiculos' : 'principal') === trilha);
      if (!sub) return res.status(404).json({ error: 'Nenhuma assinatura ativa encontrada.' });

      // Remove a assinatura no Asaas
      const delRes = await fetch(`${ASAAS_URL}/subscriptions/${sub.id}`, {
        method: 'DELETE',
        headers: { 'access_token': API_KEY },
      });
      if (!delRes.ok) {
        const t = await delRes.text();
        throw new Error(`Erro ao cancelar: ${t}`);
      }

      if (authUser?.id) await logAtividade(authUser.id, 'assinatura_cancelada', 'assinatura Asaas', { gateway: 'asaas', subscriptionId: sub.id });

      return res.status(200).json({
        cancelado: true,
        subscriptionId: sub.id,
        proximaCobranca: sub.nextDueDate,
      });
    }

    // ── Busca ou cria customer pelo CPF/email ──
    if (action === 'sync_customer') {
      const { nome, email } = body;
      if (!email) return res.status(400).json({ error: 'Email obrigatório' });

      const cpfLimpo = await cpfAutenticado(authUser?.id, body.cpf);
      let customerId = null;

      // Tenta por CPF primeiro
      if (cpfLimpo) {
        const byCpf = await asaasGet(`/customers?cpfCnpj=${cpfLimpo}`);
        if (byCpf.data?.length > 0) customerId = byCpf.data[0].id;
      }

      // Tenta por email
      if (!customerId) {
        const byEmail = await asaasGet(`/customers?email=${encodeURIComponent(email)}`);
        if (byEmail.data?.length > 0) customerId = byEmail.data[0].id;
      }

      // Cria novo customer se não encontrou
      if (!customerId) {
        const customer = await asaasPost('/customers', {
          name: nome || email,
          email,
          cpfCnpj: cpfLimpo || undefined,
        });
        customerId = customer.id;
      }

      return res.status(200).json({ customerId });
    }

    // Ações financeiras exigem role admin. `adminUser` é declarado FORA do bloco (não
    // `const` dentro do `if`) porque `transferir_pix`, mais abaixo, também precisa dele
    // pra registrar quem pediu a transferência — escopo de bloco derrubaria isso em
    // ReferenceError em runtime (só apareceria no primeiro saque de verdade).
    let adminUser = null;
    if (['financas', 'extrato', 'transferir_pix', 'simular_antecipacao', 'solicitar_antecipacao'].includes(action)) {
      adminUser = await getAuthUserNode(req);
      if (!adminUser?.id) return res.status(401).json({ error: 'Não autorizado' });
      const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
      const SVC_KEY = process.env.SUPABASE_SERVICE_KEY;
      const perfilRes = await fetch(`${SB_URL}/rest/v1/perfis?id=eq.${adminUser.id}&select=role&limit=1`, {
        headers: { apikey: SVC_KEY, Authorization: `Bearer ${SVC_KEY}` },
      });
      const [perfil] = perfilRes.ok ? await perfilRes.json() : [];
      if (perfil?.role !== 'admin') return res.status(403).json({ error: 'Acesso restrito a administradores' });
    }

    if (action === 'financas') {
      const hoje = new Date();
      const inicioMes = new Date(hoje.getFullYear(), hoje.getMonth(), 1).toISOString().split('T')[0];
      const fimMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).toISOString().split('T')[0];
      // 90 dias cobre folgado o D+32 do cartão sem a janela crescer sem limite — "a receber"
      // é o que ainda NÃO virou saldo, não um recorte do mês corrente.
      const inicioJanela90 = new Date(hoje.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      // 18/09, achado com dado real (pagamento do Marcos, R$33.001,09, cartão, CONFIRMED):
      // `/finance/balance` só devolve `{balance}` — NÃO existe `totalReceivable` na resposta
      // real do Asaas (log de diagnóstico confirmou o objeto cru). E `/finance/statistics`
      // devolve 404 (endpoint indisponível nesta conta) — as duas causas do "zerado" que a
      // seção anterior deste HANDOFF só suspeitava. Trocado por cálculo sobre `/payments`, que
      // já prova funcionar (200, dado real): "a receber" = soma de CONFIRMED ainda não
      // liberado; "recebido no mês"/"taxas" = soma de RECEIVED+CONFIRMED do mês (value/netValue).
      // Limite de paginação (100) é honesto pro volume atual; se crescer, precisa paginar.
      const [balance, doMes, pendentes] = await Promise.allSettled([
        asaasGet('/finance/balance'),
        asaasGet(`/payments?dateCreated[ge]=${inicioMes}&dateCreated[le]=${fimMes}&limit=100`),
        asaasGet(`/payments?status=CONFIRMED&dateCreated[ge]=${inicioJanela90}&limit=100`),
      ]);
      if (balance.status === 'rejected') throw new Error(balance.reason?.message || 'Erro ao buscar saldo');

      const listaMes = doMes.status === 'fulfilled' ? (doMes.value?.data || []) : [];
      const recebidosMes = listaMes.filter(p => p.status === 'RECEIVED' || p.status === 'CONFIRMED');
      const revenue = recebidosMes.reduce((s, p) => s + (Number(p.value) || 0), 0);
      const fees = recebidosMes.reduce((s, p) => s + (p.netValue != null ? (Number(p.value) || 0) - Number(p.netValue) : 0), 0);

      const listaPendente = pendentes.status === 'fulfilled' ? (pendentes.value?.data || []) : [];
      const totalReceivable = listaPendente.reduce((s, p) => s + (Number(p.value) || 0), 0);

      return res.status(200).json({
        balance: { ...balance.value, totalReceivable },
        statsMes: { revenue, fees },
      });
    }

    if (action === 'extrato') {
      const hoje = new Date();
      const inicioMes = new Date(hoje.getFullYear(), hoje.getMonth(), 1).toISOString().split('T')[0];
      const fimMes = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).toISOString().split('T')[0];
      // 18/09, achado com dado real: pagamento de CARTÃO fica `CONFIRMED` até liberar (D+32) e
      // `paymentDate` vem null até lá — filtrar só RECEIVED + paymentDate escondia qualquer
      // cobrança de cartão ainda não liquidada (foi exatamente o caso do Marcos: 0 resultados
      // com o filtro antigo, 1 com CONFIRMED via dateCreated). Filtra por `dateCreated` (quando
      // a cobrança nasceu) e inclui os dois status que representam dinheiro cobrado de verdade.
      const bruto = await asaasGet(`/payments?dateCreated[ge]=${inicioMes}&dateCreated[le]=${fimMes}&limit=100`);
      const filtrada = (bruto?.data || []).filter(p => p.status === 'RECEIVED' || p.status === 'CONFIRMED');
      return res.status(200).json({ ...bruto, data: filtrada, totalCount: filtrada.length });
    }

    if (action === 'transferir_pix') {
      const { chavePix, tipoChave, valor, descricao } = body;
      if (!chavePix || !valor) return res.status(400).json({ error: 'Chave PIX e valor são obrigatórios' });
      // Validação de valor: número > 0 e dentro de um teto configurável — evita que
      // uma sessão admin comprometida (ou CSRF) esvazie o saldo numa transferência.
      const valorNum = Number(valor);
      const tetoPix = Number(process.env.PIX_TRANSFER_MAX || 10000);
      if (!Number.isFinite(valorNum) || valorNum <= 0) return res.status(400).json({ error: 'Valor inválido' });
      if (valorNum > tetoPix) return res.status(400).json({ error: `Valor acima do teto por transferência (R$ ${tetoPix.toLocaleString('pt-BR')}). Ajuste PIX_TRANSFER_MAX se necessário.` });
      const data = await asaasPost('/transfers', {
        value: valorNum,
        pixAddressKey: chavePix,
        pixAddressKeyType: tipoChave || 'CPF',
        description: descricao || 'Transferência BidPro Brasil',
      });
      // Registra ANTES da validação por Webhook chegar (~5s depois, do lado do Asaas) —
      // é contra ESTE registro que api/asaas-validar-saque.js compara o payload recebido.
      // Sem isso, "validar" seria só responder aprovado pra qualquer coisa que chegasse.
      // Best-effort: se a gravação falhar, a validação por webhook vai recusar por não
      // achar o registro (fail-closed) — nunca aprova sem ter o que comparar.
      if (data?.id) {
        try {
          await fetch(`${process.env.VITE_SUPABASE_URL}/rest/v1/asaas_transferencias_pendentes`, {
            method: 'POST',
            headers: {
              apikey: process.env.SUPABASE_SERVICE_KEY, Authorization: `Bearer ${process.env.SUPABASE_SERVICE_KEY}`,
              'Content-Type': 'application/json', Prefer: 'return=minimal',
            },
            body: JSON.stringify({ asaas_transfer_id: data.id, valor: valorNum, chave_pix: chavePix, criado_por: adminUser.id }),
          });
        } catch { /* best-effort — fail-closed no validador cobre a ausência */ }
      }
      return res.status(200).json(data);
    }

    // ── ANTECIPAÇÃO DE RECEBÍVEL (18/09) ────────────────────────────────────────
    // Pedido do dono: verificar se dá pra liberar o valor de um recebível antes do
    // prazo padrão (D+32 no Asaas) e deixar essa opção disponível no sistema.
    // ⚠️ NÃO TESTADO CONTRA PRODUÇÃO — confirmei que a rota EXISTE de verdade
    // (POST/GET em /v3/anticipations[/simulate] respondem 401, não 404, sem
    // credencial — checado ao vivo via GitHub Actions, já que este ambiente não
    // alcança docs.asaas.com nem tem a chave de produção), mas não consegui abrir
    // a documentação (SPA renderizada em JS) pra confirmar o nome exato dos campos.
    // O nome usado abaixo (`payment`) segue a convenção do restante da API Asaas
    // (camelCase, singular). Qualquer campo errado volta como `errors[].description`
    // — ERRO ALTO E CLARO pro admin, nunca silencioso — mas ANTES de usar pra
    // valer, rode `simular_antecipacao` uma vez com um pagamento real e confira a
    // resposta manualmente.
    if (action === 'simular_antecipacao') {
      const { paymentId } = body;
      if (!paymentId) return res.status(400).json({ error: 'paymentId obrigatório (id do pagamento/recebível no Asaas)' });
      const data = await asaasGet(`/anticipations/simulate?payment=${encodeURIComponent(paymentId)}`);
      return res.status(200).json(data);
    }

    if (action === 'solicitar_antecipacao') {
      const { paymentId } = body;
      if (!paymentId) return res.status(400).json({ error: 'paymentId obrigatório (id do pagamento/recebível no Asaas)' });
      const data = await asaasPost('/anticipations', { payment: paymentId });
      // LOG DE ATIVIDADE (Cliente 360) — best-effort. Só alguns pagamentos têm vínculo local
      // com um usuário (honorário de êxito, via arrematacoes.arrematante_id); um link gerado
      // manualmente fora do fluxo do app (ver HANDOFF, achado do pagamento do Marcos) não tem
      // esse vínculo e o log simplesmente não acontece — silencioso, não é um erro.
      try {
        const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
        const KEY = process.env.SUPABASE_SERVICE_KEY;
        const r = await fetch(`${SB}/rest/v1/honorarios_recebimentos?gateway_payment_id=eq.${encodeURIComponent(paymentId)}&select=arrematacao_id&limit=1`, {
          headers: { apikey: KEY, Authorization: `Bearer ${KEY}` },
        });
        const [rec] = r.ok ? await r.json() : [];
        if (rec?.arrematacao_id) {
          const r2 = await fetch(`${SB}/rest/v1/arrematacoes?id=eq.${rec.arrematacao_id}&select=arrematante_id`, {
            headers: { apikey: KEY, Authorization: `Bearer ${KEY}` },
          });
          const [arr] = r2.ok ? await r2.json() : [];
          if (arr?.arrematante_id) await logAtividade(arr.arrematante_id, 'antecipacao_solicitada', `R$ ${data?.netValue ?? ''} líquido`, { paymentId, bruto: data?.value, taxa: data?.fee });
        }
      } catch { /* log é best-effort */ }
      return res.status(200).json(data);
    }

    return res.status(400).json({ error: 'Ação inválida' });
  } catch (err) {
    console.error('Asaas error:', err.message);
    alertarErro({ rota: '/api/asaas', erro: err.message, extra: { action } });
    // O motivo real (ex.: `errors[].description` do Asaas, já extraído por asaasGet/asaasPost)
    // ia só pro Sentry — que está DORMENTE até SENTRY_DSN existir (docs/ENVS_VERCEL.md, ainda
    // pendente) — e pro e-mail de alerta. O admin ficava só com "Erro interno no processamento",
    // sem NENHUMA pista, justamente nas ações (simular/solicitar antecipação) que o próprio
    // comentário pediu pra "conferir a resposta manualmente" antes de confiar. Toda ação aqui já
    // passou pelo gate de admin/dono-do-recurso lá em cima — o texto vem do Asaas, não é stack
    // trace nem segredo interno, então é seguro devolver pro admin.
    return res.status(500).json({ error: err.message || 'Erro interno no processamento' });
  }
}
