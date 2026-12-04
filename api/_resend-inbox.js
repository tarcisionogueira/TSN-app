/**
 * INBOX DO RESEND (04/12, dono) — a caixa pessoal (tarcisio@…) é um Inbox do Resend (threads, rascunhos,
 * respostas). Até aqui o PWA só conhecia a cópia em `email_caixa`: rascunho criado no Inbox (inclusive pelo
 * Claude) não aparecia, e a resposta dada pelo app saía pelo /emails comum, fora do fio do Inbox.
 *
 * Só o SERVIDOR fala com a API (a chave nunca vai ao navegador). Contrato conferido na documentação em
 * 04/12 (resend.com/docs/api-reference/inboxes/*): o `{inbox_id}` do caminho aceita o próprio endereço;
 * o id de cada mensagem do Inbox é o MESMO `resend_email_id` que o webhook grava em `email_caixa`
 * (conferido na conversa "RES: Aprovação de crédito MARLON & SOLANGE", nas duas direções).
 *
 * Toda função devolve { ok, status, data } ou { ok:false, status, erro } — nunca "vazio" por erro:
 * 404 do Inbox (endereço que não é Inbox) é dito como `semInbox`, diferente de "não consegui ler".
 */
const BASE = 'https://api.resend.com';
const KEY = () => process.env.RESEND_API_KEY;

export async function inboxApi(caminho, { method = 'GET', body, idempotencia, timeoutMs = 12000 } = {}) {
  const key = KEY();
  if (!key) return { ok: false, status: 503, erro: 'Envio de e-mail não configurado (RESEND_API_KEY ausente).' };
  try {
    const r = await fetch(`${BASE}${caminho}`, {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        'User-Agent': 'bidpro-caixa/1.0', // sem User-Agent a API responde 403 (código 1010)
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(idempotencia ? { 'Idempotency-Key': String(idempotencia).slice(0, 256) } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) {
      const msg = data?.message || data?.error || `HTTP ${r.status}`;
      console.error('[resend-inbox]', method, caminho.split('?')[0], r.status, String(msg).slice(0, 200));
      return { ok: false, status: r.status, erro: String(msg).slice(0, 300) };
    }
    return { ok: true, status: r.status, data };
  } catch (e) {
    console.error('[resend-inbox]', method, caminho.split('?')[0], String(e?.message || e));
    return { ok: false, status: 502, erro: e?.name === 'TimeoutError' ? 'o Resend não respondeu a tempo' : String(e?.message || e).slice(0, 200) };
  }
}

const enc = encodeURIComponent;
export const caminhoInbox = (endereco) => `/inboxes/${enc(endereco)}`;

// ── RASCUNHOS ─────────────────────────────────────────────────────────────────────────────────
export async function listarRascunhos(endereco) {
  const itens = [];
  let after = null;
  for (let pagina = 0; pagina < 5; pagina++) {
    const r = await inboxApi(`${caminhoInbox(endereco)}/drafts?limit=100${after ? `&after=${enc(after)}` : ''}`);
    if (!r.ok) return { ...r, semInbox: r.status === 404 };
    const lote = Array.isArray(r.data?.data) ? r.data.data : null;
    if (!lote) return { ok: false, status: 502, erro: 'o Resend devolveu a lista de rascunhos num formato inesperado' };
    itens.push(...lote);
    if (!r.data.has_more || !lote.length) break;
    after = lote[lote.length - 1].id;
  }
  return { ok: true, data: itens };
}
export const lerRascunho = (endereco, id) => inboxApi(`${caminhoInbox(endereco)}/drafts/${enc(id)}`);
export const atualizarRascunho = (endereco, id, campos) => inboxApi(`${caminhoInbox(endereco)}/drafts/${enc(id)}`, { method: 'PATCH', body: campos });
export const apagarRascunho = (endereco, id) => inboxApi(`${caminhoInbox(endereco)}/drafts/${enc(id)}`, { method: 'DELETE' });
export const enviarRascunho = (endereco, id, idempotencia) => inboxApi(`${caminhoInbox(endereco)}/drafts/${enc(id)}/send`, { method: 'POST', body: {}, idempotencia, timeoutMs: 25000 });

// ── RESPOSTA NO FIO ───────────────────────────────────────────────────────────────────────────
export const responderNoFio = (endereco, threadId, emailId, corpo, idempotencia) =>
  inboxApi(`${caminhoInbox(endereco)}/threads/${enc(threadId)}/emails/${enc(emailId)}/reply`, { method: 'POST', body: corpo, idempotencia, timeoutMs: 25000 });

// Em que CONVERSA do Inbox está a mensagem `emailId`? A API não devolve o thread de uma mensagem solta
// (o objeto da mensagem não traz thread_id), então procura pela busca do Inbox — assunto + o dia da
// mensagem — e confirma pela lista de mensagens de cada conversa candidata. Devolve:
//   { ok:true, threadId }            achou
//   { ok:true, threadId:null }       procurou e a mensagem não está neste Inbox (ex.: importada do Gmail)
//   { ok:false, erro, semInbox? }    não deu para procurar — quem chama NÃO pode tratar como "não está"
export async function localizarConversa(endereco, { emailId, assunto, criadoEm }) {
  if (!emailId) return { ok: true, threadId: null };
  const dia = (d) => new Date(d).toISOString().slice(0, 10);
  const t = Date.parse(criadoEm);
  const palavras = String(assunto || '').replace(/^\s*((re|res|fw|fwd|enc|rv)\s*:\s*)+/i, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 2).slice(0, 8);
  const qs = new URLSearchParams({ folders: 'inbox,archive,sent,spam,trash', limit: '20' });
  if (palavras.length) qs.set('query', palavras.join(' '));
  if (Number.isFinite(t)) { qs.set('start_date', dia(t - 864e5)); qs.set('end_date', dia(t + 864e5)); }
  const r = await inboxApi(`${caminhoInbox(endereco)}/threads/search?${qs}`);
  if (!r.ok) return { ok: false, erro: r.erro, semInbox: r.status === 404 };
  const conversas = Array.isArray(r.data?.data) ? r.data.data : null;
  if (!conversas) return { ok: false, erro: 'busca do Inbox em formato inesperado' };
  const casada = conversas.find((c) => c?.matched_email_id === emailId);
  if (casada) return { ok: true, threadId: casada.id };
  for (const c of conversas.slice(0, 6)) {
    const l = await inboxApi(`${caminhoInbox(endereco)}/threads/${enc(c.id)}/emails?limit=100`);
    if (!l.ok) return { ok: false, erro: l.erro };
    if ((l.data?.data || []).some((m) => m?.id === emailId)) return { ok: true, threadId: c.id };
  }
  return { ok: true, threadId: null };
}
