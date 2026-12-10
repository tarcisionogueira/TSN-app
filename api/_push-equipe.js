/**
 * Aviso no CELULAR da equipe (web push) — 10/12, arena do WhatsApp: "lead quente que escala às 21 h
 * perde a janela de 24 h". O e-mail de escalada ficava parado na caixa; o push chega no PWA de
 * Atendimento instalado (o Romualdo e o dono já autorizaram notificação — push_subscriptions).
 *
 * Roda no Edge e no Node (só fetch + Web Crypto). Best-effort: NUNCA lança — devolve o placar e
 * registra o motivo no log, para quem chama seguir o fluxo principal (gravar/responder).
 */
import { enviarWebPush } from './_webpush.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;

async function sbGet(path) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: { apikey: SVC, Authorization: `Bearer ${SVC}` }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}`);
  return r.json();
}

/** Atendente padrão do WhatsApp (app_config 'wa_atendente_padrao'), ou null. */
export async function atendentePadraoWa() {
  try {
    const r = await fetch(`${SB}/rest/v1/rpc/wa_atendente_padrao`, {
      method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' }, body: '{}',
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) { console.warn('[push-equipe] atendente padrão ilegível:', r.status); return null; }
    const [a] = await r.json();
    return a?.id ? a : null;
  } catch (e) { console.warn('[push-equipe] atendente padrão ilegível:', e?.message || e); return null; }
}

/**
 * Manda `payload` ({ title, body, url, tag }) para todos os aparelhos dos `userIds`.
 * Devolve { enviados, aparelhos, motivo? }.
 */
export async function avisarNoCelular(userIds, payload) {
  const ids = [...new Set((userIds || []).filter(Boolean))];
  const vapid = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY, subject: 'mailto:alertas@bidprobrasil.com.br' };
  if (!ids.length) return { enviados: 0, aparelhos: 0, motivo: 'ninguém a avisar' };
  if (!SB || !SVC) return { enviados: 0, aparelhos: 0, motivo: 'Supabase não configurado' };
  if (!vapid.publicKey || !vapid.privateKey) { console.warn('[push-equipe] VAPID ausente — aviso não sai'); return { enviados: 0, aparelhos: 0, motivo: 'VAPID ausente' }; }
  let subs;
  try { subs = await sbGet(`push_subscriptions?user_id=in.(${ids.map(encodeURIComponent).join(',')})&select=endpoint,p256dh,auth`); }
  catch (e) { console.warn('[push-equipe] não li as inscrições:', e?.message || e); return { enviados: 0, aparelhos: 0, motivo: 'inscrições ilegíveis' }; }
  if (!subs?.length) { console.warn('[push-equipe] ninguém com notificação ligada entre', ids.length, 'pessoa(s)'); return { enviados: 0, aparelhos: 0, motivo: 'sem notificação ligada' }; }
  const corpo = { icon: '/logo.svg', ...payload, body: String(payload.body || '').slice(0, 180) };
  let enviados = 0;
  await Promise.all(subs.map(async (s) => {
    const r = await enviarWebPush(s, corpo, vapid, { ttl: 6 * 3600 });
    if (r.ok) { enviados++; return; }
    if (r.status === 404 || r.status === 410) {
      // Aparelho desinscrito: some da lista para não tentar de novo.
      await fetch(`${SB}/rest/v1/push_subscriptions?endpoint=eq.${encodeURIComponent(s.endpoint)}`, { method: 'DELETE', headers: { apikey: SVC, Authorization: `Bearer ${SVC}` } })
        .catch((e) => console.warn('[push-equipe] não removi inscrição vencida:', e?.message || e));
    } else console.warn('[push-equipe] push recusado:', r.status || r.erro);
  }));
  return { enviados, aparelhos: subs.length };
}
