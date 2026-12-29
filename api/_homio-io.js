/**
 * I/O compartilhado da integração Homio (11/11): banco, e-mail de ativação e aviso de volta à Homio.
 * As regras puras estão em `_homio.js`. Usado por `homio-lead.js`, `ativar-conta.js` e
 * `homio-reenvio-cron.js`.
 *
 * Variáveis (nomes; valores só no painel da Vercel — o repositório é público):
 *   HOMIO_WEBHOOK_SECRET  segredo que a Homio manda no cabeçalho `x-homio-secret` ao chamar
 *                         /api/homio-lead; também deriva o token do link de ativação
 *   HOMIO_WEBHOOK_URL     (opcional) URL do endpoint do desenvolvedor da Homio, para onde avisamos
 *                         `conta_criada` (com o link), `ja_tinha_conta` e `conta_ativada` — com o
 *                         HOMIO_WEBHOOK_SECRET no cabeçalho `x-webhook-secret`
 */
import { enviarEmail } from './_email.js';
import { tokenAtivacao, corpoAvisoHomio, textoAtivacao, linkWhatsAtivacao, veioDeForaDaHomio } from './_homio.js';

export const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
export const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
// Sempre com www: o domínio sem www redireciona, e POST/GET de terceiros pode se perder no redirect (08/11, MP).
export const APP_URL = 'https://www.bidprobrasil.com.br';
export const SEGREDO = () => (process.env.HOMIO_WEBHOOK_SECRET || '').trim();

export function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: {
      apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`,
      'Content-Type': 'application/json', ...(opts.headers || {}),
    },
    signal: opts.signal || AbortSignal.timeout(10000),
  });
}

/** Atualiza a linha e CONFERE: `fetch` não lança em 4xx, e uma escrita perdida aqui some sem rastro. */
export async function atualizarLead(id, campos) {
  const r = await sb(`homio_leads?id=eq.${id}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ ...campos, atualizado_em: new Date().toISOString() }),
  });
  if (!r.ok) {
    const det = (await r.text().catch(() => '')).slice(0, 200);
    console.error('[homio] gravação do lead falhou', id, r.status, det);
    return false;
  }
  return true;
}

export function linkAtivacao(lead) {
  const t = tokenAtivacao(lead?.id, SEGREDO());
  return t ? `${APP_URL}/api/ativar-conta?t=${t.token}` : null;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/**
 * Manda o e-mail "Ative sua conta" no formato de carta (dono, 26/10) e grava o desfecho.
 * Orçamento do Resend estourado NÃO é sucesso: `enviarEmail` põe na fila do dia seguinte, e isso
 * fica escrito em `email_ativacao_erro` para o health-check e o painel enxergarem.
 */
export async function enviarEmailAtivacao(lead) {
  const link = linkAtivacao(lead);
  if (!link) {
    await atualizarLead(lead.id, { email_ativacao_erro: 'sem HOMIO_WEBHOOK_SECRET: link de ativação não pode ser montado' });
    return { ok: false, erro: 'sem_segredo' };
  }
  const primeiro = String(lead.nome || '').split(' ')[0];
  const saudacao = primeiro ? `Olá, ${primeiro}!` : 'Olá!';
  const { assunto, abertura } = textoAtivacao(lead.campanha);
  // Medido em 29/12: nenhum cadastro da página recebia WhatsApp, e o e-mail não dizia onde falar com a equipe.
  const whats = linkWhatsAtivacao(lead.campanha);
  const convite = 'Quer comprar um imóvel em leilão ou ficou com alguma dúvida? Chame a nossa equipe no WhatsApp.';
  const paragrafos = [
    abertura,
    'Para entrar, é só ativar a conta e criar a sua senha pelo botão abaixo. O link vale por 30 dias.',
    'Na plataforma você encontra imóveis e veículos de leilão do Brasil inteiro, com os editais organizados e o mapa de cada lote.',
    'Se não foi você que se inscreveu, pode ignorar este e-mail: nenhuma conta é acessada sem este link.',
  ];
  let r;
  try {
    r = await enviarEmail({
      to: lead.email,
      subject: assunto,
      html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#0f172a;font-size:14px;line-height:1.7">
        <p>${esc(saudacao)}</p>
        ${paragrafos.slice(0, 2).map((p) => `<p>${esc(p)}</p>`).join('')}
        <p style="margin:22px 0"><a href="${esc(link)}" style="background:#1d4ed8;color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:700">Ativar minha conta</a></p>
        <p>${esc(paragrafos[2])}</p>
        ${whats ? `<p>${esc(convite)}</p>
        <p style="margin:22px 0"><a href="${esc(whats)}" style="background:#16a34a;color:#fff;text-decoration:none;padding:12px 22px;border-radius:10px;font-weight:700">Falar no WhatsApp</a></p>` : ''}
        <p>${esc(paragrafos[3])}</p>
        <p>Atenciosamente,</p>
        <p>Tarcísio Nogueira<br>BidPro Brasil</p>
      </div>`,
      text: `${saudacao}\n\n${paragrafos[0]}\n\n${paragrafos[1]}\n\n${link}\n\n${paragrafos[2]}\n\n${whats ? `${convite}\n\n${whats}\n\n` : ''}${paragrafos[3]}\n\nAtenciosamente,\n\nTarcísio Nogueira\nBidPro Brasil`,
      meta: { userId: lead.user_id, tipo: 'homio_ativacao' },
    });
  } catch (e) {
    r = { ok: false, error: String(e?.message || e) };
  }
  if (r?.ok) {
    await atualizarLead(lead.id, { email_ativacao_em: new Date().toISOString(), email_ativacao_erro: null });
    return { ok: true };
  }
  // `suprimido` é recusa DEFINITIVA (endereço na lista de supressão): o cron de reenvio pula todo
  // motivo que começa com essa palavra. Não mude o prefixo sem mudar o filtro de homio-reenvio-cron.js.
  const motivo = r?.enfileirado ? 'enfileirado: orçamento diário do Resend excedido (sai na drenagem da fila)'
    : r?.suprimido ? 'suprimido: endereço na lista de supressão (bounce/reclamação), não se reenvia'
    : String(r?.error || 'falha desconhecida');
  await atualizarLead(lead.id, { email_ativacao_erro: motivo.slice(0, 300) });
  return { ok: false, erro: motivo, enfileirado: !!r?.enfileirado };
}

/**
 * Avisa a Homio (webhook de entrada) e grava o desfecho. Sem HOMIO_WEBHOOK_URL o aviso é PULADO —
 * e fica dito: `pulado: 'sem_url'`, não um sucesso calado. Falha entra na fila do cron.
 */
// ─── CONTATO NA HOMIO PELA API (13/12) ─────────────────────────────────────────────────────────────────────
// Quem se inscreve na palestra pela IA do WhatsApp (ou pela fila) não existe na Homio: o aviso abaixo voltava
// 400 `invalid_event_or_contact` e a pessoa ficava fora do funil do Romualdo. Upsert por e-mail/telefone (não
// duplica quem já está lá), com tags de origem para o rastreio dele. Precisa do escopo de ESCRITA de contatos no
// token da Integração Privada (HOMIO_API_TOKEN); sem ele, o motivo fica em `homio_contato_erro`.
const HOMIO_API = 'https://services.leadconnectorhq.com';
const HOMIO_LOCATION_PADRAO = 'NwuSaveGm8TjAV7Ij4in';

/** Telefone em E.164 para a API (+55…). Vazio quando não há número utilizável. */
export function telefoneE164(t) {
  const d = String(t || '').replace(/\D/g, '');
  if (!d) return '';
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) return `+${d}`;
  if (d.length === 10 || d.length === 11) return `+55${d}`;
  return '';
}

/** Corpo do upsert (puro, testável). */
export function corpoContatoHomio(lead, locationId) {
  const nome = String(lead?.nome || '').trim();
  const [primeiro, ...resto] = nome.split(/\s+/).filter(Boolean);
  const origem = String(lead?.utm?.utm_source || '').startsWith('whatsapp') ? 'bidpro-whatsapp' : 'bidpro-inscricao';
  const tel = telefoneE164(lead?.telefone);
  return {
    locationId,
    email: lead?.email || undefined,
    ...(tel ? { phone: tel } : {}),
    ...(primeiro ? { firstName: primeiro } : {}),
    ...(resto.length ? { lastName: resto.join(' ') } : {}),
    ...(nome ? { name: nome } : {}),
    source: 'BidPro Brasil (WhatsApp oficial)',
    tags: [origem, `palestra-${lead?.campanha || 'lancamento'}`],
  };
}

export async function criarContatoHomio(lead) {
  if (lead?.homio_contact_id) return { ok: true, id: lead.homio_contact_id, ja: true };
  const token = (process.env.HOMIO_API_TOKEN || '').trim();
  if (!token) return { ok: false, pulado: 'HOMIO_API_TOKEN não configurado' };
  const locationId = (process.env.HOMIO_LOCATION_ID || HOMIO_LOCATION_PADRAO).trim();
  let erro = null; let id = null;
  try {
    const r = await fetch(`${HOMIO_API}/contacts/upsert`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Version: '2021-07-28', 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(corpoContatoHomio(lead, locationId)),
      // 8 s: roda também dentro da inscrição pelo WhatsApp (que espera o /api/homio-lead por 25 s); o que não
      // couber aqui o homio-reenvio-cron refaz em 10 min.
      signal: AbortSignal.timeout(8000),
    });
    const j = await r.json().catch(() => null);
    id = j?.contact?.id || null;
    if (!r.ok || !id) erro = `HTTP ${r.status} ${JSON.stringify(j || {}).slice(0, 160)}`;
  } catch (e) {
    erro = String(e?.message || e);
  }
  if (erro) {
    await atualizarLead(lead.id, { homio_contato_erro: erro.slice(0, 300) });
    console.error('[homio] contato não criado na Homio', lead.id, erro);
    return { ok: false, erro };
  }
  // Contato criado: o aviso pendente volta a ter tentativas (tinha esgotado as 10 no 400).
  await atualizarLead(lead.id, { homio_contact_id: id, homio_contato_erro: null, homio_aviso_tentativas: 0 });
  return { ok: true, id };
}

export async function avisarHomio(evento, lead) {
  // 13/12 (dono): quem não veio da Homio não é mandado a ela (nem contato, nem aviso), para não virar lead do
  // lançador e gerar repasse indevido. Porta única: todo aviso passa por aqui.
  if (veioDeForaDaHomio(lead?.utm)) return { ok: false, pulado: 'fora_da_homio' };
  const url = (process.env.HOMIO_WEBHOOK_URL || '').trim();
  if (!url) return { ok: false, pulado: 'sem_url' };
  // Sem contato na Homio o aviso volta 400: cria antes (13/12). Falhou criar → segue, e o erro fica registrado.
  if (!lead?.homio_contact_id && lead?.campanha !== 'whatsapp') {
    const c = await criarContatoHomio(lead);
    if (c.ok && c.id) lead = { ...lead, homio_contact_id: c.id };
  }
  let ok = false; let erro = null;
  try {
    const r = await fetch(url, {
      method: 'POST',
      // Autenticação do aviso (pedido do desenvolvedor da Homio, 17/11): o MESMO segredo compartilhado
      // que eles já usam para chamar /api/homio-lead, no cabeçalho `x-webhook-secret`.
      headers: { 'Content-Type': 'application/json', ...(SEGREDO() ? { 'x-webhook-secret': SEGREDO() } : {}) },
      body: JSON.stringify(corpoAvisoHomio(evento, lead, evento === 'conta_criada' ? linkAtivacao(lead) : null)),
      signal: AbortSignal.timeout(8000),
    });
    ok = r.ok;
    if (!ok) erro = `HTTP ${r.status} ${(await r.text().catch(() => '')).slice(0, 150)}`;
  } catch (e) {
    erro = String(e?.message || e);
  }
  const g = await sb('rpc/homio_lead_registrar_aviso', {
    method: 'POST',
    body: JSON.stringify({ p_id: lead.id, p_evento: evento, p_ok: ok, p_erro: erro }),
  }).catch((e) => ({ ok: false, status: String(e?.message || e) }));
  if (!g.ok) console.error('[homio] desfecho do aviso não gravado', lead.id, evento, g.status);
  if (!ok) console.error('[homio] aviso à Homio falhou', evento, lead.id, erro);
  return { ok, erro };
}
