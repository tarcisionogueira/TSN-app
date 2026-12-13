/**
 * _meta-produto.js — origem de cada compra de produto + eventos ao conjunto de dados da CAMPANHA do produto.
 *
 * Pedido do Romualdo (13/12): com o PPA7D vendido no checkout da BidPro (antes era Kiwify), as campanhas
 * de lançamento — que otimizam no conjunto de dados 1861189981704142 — deixaram de ver a venda. Aqui:
 *   1. `atribuicaoDoPedido` junta a origem desta compra (UTMs, fbclid→fbc, fbp, gclid, IP, navegador, página);
 *   2. `iniciarCheckoutMeta` grava essa origem na compra e manda InitiateCheckout;
 *   3. `compraMeta` manda o Purchase quando o webhook confirma o pagamento.
 * Só age em produto com `meta_dataset_id` no cadastro (cursos_admin/ebooks_admin). Nunca bloqueia o
 * checkout nem o webhook: o desfecho de cada envio fica em compras_produtos.meta_capi.
 */
import { enviarEventoDataset, montarUserData } from './_meta-capi.js';

const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const H = { apikey: SVC, Authorization: `Bearer ${SVC}` };
const APP_URL = 'https://www.bidprobrasil.com.br';
const UUID = /^[0-9a-f-]{36}$/i;

const corta = (v, n = 300) => { const s = String(v ?? '').trim(); return s ? s.slice(0, n) : null; };

function ipDoPedido(req) {
  const xf = String(req?.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  return corta(xf || req?.headers?.['x-real-ip'], 64);
}

// `atrib` vem da tela (lerMarketing + cookies _fbp/_fbc + a URL da página). IP e navegador vêm do pedido,
// nunca da tela. O fbc segue o formato do Meta (fb.1.<ms>.<fbclid>): o cookie _fbc quando existe, senão
// reconstruído do fbclid capturado.
export function atribuicaoDoPedido(req, atrib) {
  const a = atrib && typeof atrib === 'object' ? atrib : {};
  const fbclid = corta(a.fbclid);
  const fbcCookie = corta(a.fbc);
  const out = {
    utm_source: corta(a.utm_source, 120), utm_medium: corta(a.utm_medium, 120), utm_campaign: corta(a.utm_campaign, 200),
    utm_content: corta(a.utm_content, 200), utm_term: corta(a.utm_term, 200),
    fbclid, gclid: corta(a.gclid), gbraid: corta(a.gbraid), wbraid: corta(a.wbraid),
    fbc: /^fb\.\d\.\d+\./.test(fbcCookie || '') ? fbcCookie : (fbclid ? `fb.1.${Date.now()}.${fbclid}` : null),
    fbp: /^fb\.\d\.\d+\./.test(corta(a.fbp) || '') ? corta(a.fbp) : null,
    referrer: corta(a.referrer, 120), landing: corta(a.landing, 200),
    pagina: /^https:\/\/(www\.)?bidprobrasil\.com\.br\//.test(String(a.pagina || '')) ? corta(a.pagina, 300) : null,
    ip: ipDoPedido(req), ua: corta(req?.headers?.['user-agent'], 400),
    em: new Date().toISOString(),
  };
  for (const k of Object.keys(out)) if (out[k] == null) delete out[k];
  return out;
}

async function lerJson(url) {
  const r = await fetch(url, { headers: H });
  if (!r.ok) throw new Error(`${url.split('/rest/v1/')[1]?.split('?')[0]} HTTP ${r.status}`);
  return r.json();
}

async function datasetDoProduto(tipo, id) {
  const tabela = tipo === 'curso' ? 'cursos_admin' : tipo === 'ebook' ? 'ebooks_admin' : null;
  if (!tabela || !UUID.test(String(id || ''))) return { dataset: null, titulo: null };
  const [p] = await lerJson(`${SB}/rest/v1/${tabela}?id=eq.${id}&select=meta_dataset_id,titulo`);
  return { dataset: p?.meta_dataset_id || null, titulo: p?.titulo || null };
}

// Grava o desfecho do envio sem apagar o do outro evento (leitura + escrita; volume é de uma compra).
async function registrarDesfecho(compraId, chave, resultado) {
  try {
    const [c] = await lerJson(`${SB}/rest/v1/compras_produtos?id=eq.${compraId}&select=meta_capi`);
    const meta = { ...(c?.meta_capi || {}), [chave]: { ...resultado, em: new Date().toISOString() } };
    const r = await fetch(`${SB}/rest/v1/compras_produtos?id=eq.${compraId}`, {
      method: 'PATCH', headers: { ...H, 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify({ meta_capi: meta }),
    });
    if (!r.ok) console.error('[meta-produto] desfecho não gravado', compraId, chave, r.status);
  } catch (e) { console.error('[meta-produto] desfecho não gravado', compraId, chave, e?.message || e); }
}

async function dadosDoComprador(userId) {
  if (!UUID.test(String(userId || ''))) return {};
  const [p] = await lerJson(`${SB}/rest/v1/perfis?id=eq.${userId}&select=nome,telefone,endereco_cidade,endereco_uf`);
  return { nome: p?.nome, telefone: p?.telefone, cidade: p?.endereco_cidade, uf: p?.endereco_uf };
}

/**
 * No início do checkout (logo depois de `comprar_produto_iniciar`). Grava a origem na compra — para TODO
 * produto, porque é a resposta a "de onde veio esta venda" — e manda InitiateCheckout ao conjunto de dados
 * do produto, se houver. Nunca lança.
 */
export async function iniciarCheckoutMeta({ req, atrib, compraId, userId, email, produtoTipo, produtoId, valor }) {
  if (!UUID.test(String(compraId || ''))) return { skipped: 'sem_compra' };
  const a = atribuicaoDoPedido(req, atrib);
  try {
    const r = await fetch(`${SB}/rest/v1/compras_produtos?id=eq.${compraId}`, {
      method: 'PATCH', headers: { ...H, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: JSON.stringify({ atribuicao: a }),
    });
    const linhas = r.ok ? await r.json().catch(() => []) : [];
    if (!r.ok || !linhas.length) console.error('[meta-produto] origem da compra não gravada', compraId, r.status);
  } catch (e) { console.error('[meta-produto] origem da compra não gravada', compraId, e?.message || e); }

  try {
    const { dataset, titulo } = await datasetDoProduto(produtoTipo, produtoId);
    if (!dataset) return { skipped: 'produto_sem_dataset' };
    const comprador = await dadosDoComprador(userId);
    const res = await enviarEventoDataset({
      datasetId: dataset, eventName: 'InitiateCheckout', eventId: `ic_${compraId}`,
      userData: montarUserData({ email, ...comprador, userId, fbc: a.fbc, fbp: a.fbp, clientIp: a.ip, userAgent: a.ua }),
      customData: { currency: 'BRL', value: Number(valor) || 0, content_ids: [String(produtoId)], content_type: 'product', content_name: titulo || undefined, num_items: 1 },
      sourceUrl: a.pagina || `${APP_URL}/#/p/${produtoTipo}/${produtoId}`,
    });
    await registrarDesfecho(compraId, 'InitiateCheckout', res);
    return res;
  } catch (e) {
    console.error('[meta-produto] InitiateCheckout:', e?.message || e);
    return { ok: false, erro: String(e?.message || e) };
  }
}

/**
 * Pagamento confirmado (webhook Asaas/MP, só na ativação de verdade — nunca em `ja_ativo`). Usa a origem
 * gravada no início do checkout; IP/navegador são os do comprador, não os do gateway. Nunca lança.
 */
export async function compraMeta({ compraId, email, gateway, gatewayPaymentId }) {
  try {
    if (!UUID.test(String(compraId || ''))) return { skipped: 'sem_compra' };
    const [c] = await lerJson(`${SB}/rest/v1/compras_produtos?id=eq.${compraId}&select=user_id,produto_tipo,produto_id,valor,atribuicao,pago_em`);
    if (!c) return { skipped: 'compra_nao_encontrada' };
    const { dataset, titulo } = await datasetDoProduto(c.produto_tipo, c.produto_id);
    if (!dataset) return { skipped: 'produto_sem_dataset' };
    const a = c.atribuicao || {};
    const comprador = await dadosDoComprador(c.user_id);
    const res = await enviarEventoDataset({
      datasetId: dataset, eventName: 'Purchase', eventId: `pur_prod_${compraId}`,
      userData: montarUserData({ email, ...comprador, userId: c.user_id, fbc: a.fbc, fbp: a.fbp, clientIp: a.ip, userAgent: a.ua }),
      customData: {
        currency: 'BRL', value: Number(c.valor) || 0, order_id: String(compraId),
        content_ids: [String(c.produto_id)], content_type: 'product', content_name: titulo || undefined, num_items: 1,
        ...(a.utm_source ? { utm_source: a.utm_source } : {}), ...(a.utm_campaign ? { utm_campaign: a.utm_campaign } : {}),
        ...(a.utm_content ? { utm_content: a.utm_content } : {}), ...(gateway ? { gateway } : {}),
        ...(gatewayPaymentId ? { transaction_id: String(gatewayPaymentId) } : {}),
      },
      sourceUrl: a.pagina || `${APP_URL}/#/p/${c.produto_tipo}/${c.produto_id}`,
    });
    await registrarDesfecho(compraId, 'Purchase', res);
    return res;
  } catch (e) {
    console.error('[meta-produto] Purchase:', e?.message || e);
    return { ok: false, erro: String(e?.message || e) };
  }
}
