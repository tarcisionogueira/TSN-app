/**
 * Credencial Google do app (16/12): agenda + Google Meet com transcrição.
 *
 * Ordem: a credencial conectada pela tela (tabela `google_credencial`, gravada por api/google-oauth.js)
 * e, sem ela, o refresh token antigo da Vercel (GOOGLE_OAUTH_REFRESH_TOKEN). Roda no Edge e no Node
 * (só fetch). O client id/secret continuam na Vercel (GOOGLE_OAUTH_CLIENT_ID / _SECRET).
 */
const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

/**
 * Cliente OAuth da conexão pela tela (Meet). 16/12: o cliente antigo da Vercel (GOOGLE_OAUTH_*) mora num projeto
 * do Google Cloud fora da reimob e também serve o Google Ads — trocá-lo derrubaria o Ads. O Meet usa o cliente
 * próprio (GOOGLE_MEET_CLIENT_ID / _SECRET) ou o do Google Ads (mesmo projeto da reimob), e só cai no antigo sem os dois.
 * O refresh token gravado pela tela SÓ renova com o MESMO cliente que o emitiu.
 */
export function clienteMeet() {
  // Ordem: cliente próprio do Meet → cliente do Google Ads (é o "BidPro Brasil - Web" do projeto da reimob, onde a
  // Meet API está ativa e o retorno /api/google-oauth está cadastrado) → cliente antigo. Sempre o PAR id+secret do
  // mesmo cliente, nunca o id de um com a chave de outro.
  const pares = [
    [process.env.GOOGLE_MEET_CLIENT_ID, process.env.GOOGLE_MEET_CLIENT_SECRET, 'meet'],
    [process.env.GOOGLE_ADS_CLIENT_ID, process.env.GOOGLE_ADS_CLIENT_SECRET, 'ads'],
    [process.env.GOOGLE_OAUTH_CLIENT_ID, process.env.GOOGLE_OAUTH_CLIENT_SECRET, 'agenda'],
  ];
  for (const [id, secret, origem] of pares) {
    if (id?.trim() && secret?.trim()) return { id: id.trim(), secret: secret.trim(), origem };
  }
  return null;
}

export const ESCOPOS_GOOGLE = [
  'openid', 'email',
  'https://www.googleapis.com/auth/calendar.events',
  // Meet REST API: criar a sala, ligar a transcrição automática e ler a transcrição depois.
  'https://www.googleapis.com/auth/meetings.space.created',
  'https://www.googleapis.com/auth/meetings.space.settings',
  'https://www.googleapis.com/auth/meetings.space.readonly',
];

let cache = null; // { token, exp, escopos }

async function credencialDoBanco() {
  if (!SB || !SVC) return null;
  const r = await fetch(`${SB}/rest/v1/google_credencial?id=eq.1&select=refresh_token,escopos`, {
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}` }, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`google_credencial ilegível: PostgREST ${r.status}`);
  const [c] = await r.json();
  return c?.refresh_token ? c : null;
}

/** Registra o último erro do Google na credencial (aparece na tela de conexão). Nunca lança. */
export async function registrarErroGoogle(msg) {
  if (!SB || !SVC) return;
  await fetch(`${SB}/rest/v1/google_credencial?id=eq.1`, {
    method: 'PATCH',
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ ultimo_erro: String(msg || '').slice(0, 500), ultimo_erro_em: new Date().toISOString() }),
  }).catch((e) => console.warn('[google] não registrei o erro:', e?.message || e));
}

/**
 * Access token válido, ou null quando não há credencial nenhuma (o chamador segue sem Google).
 * Lança em falha REAL (token revogado, Google fora): "não configurado" e "não consegui" são coisas diferentes.
 */
export async function tokenGoogle() {
  if (cache && cache.exp > Date.now() + 60_000) return cache;
  const doBanco = await credencialDoBanco();
  // Credencial da tela → cliente do Meet; refresh token antigo da Vercel → cliente antigo.
  const cli = doBanco ? clienteMeet() : { id: process.env.GOOGLE_OAUTH_CLIENT_ID, secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET };
  const client_id = cli?.id; const client_secret = cli?.secret;
  if (!client_id || !client_secret) return null;
  const refresh_token = doBanco?.refresh_token || process.env.GOOGLE_OAUTH_REFRESH_TOKEN;
  if (!refresh_token) return null;
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id, client_secret, refresh_token, grant_type: 'refresh_token' }),
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const msg = `Google token: ${data.error_description || data.error || res.status}`;
    if (doBanco) await registrarErroGoogle(msg);
    throw new Error(msg);
  }
  cache = {
    token: data.access_token,
    exp: Date.now() + (Number(data.expires_in) || 3000) * 1000,
    escopos: String(data.scope || doBanco?.escopos || ''),
    origem: doBanco ? 'tela' : 'vercel',
  };
  return cache;
}

/** O token atual tem permissão para o Meet? (o antigo da Vercel só tinha a agenda). */
export function temEscopoMeet(t) {
  return !!t && /meetings\.space\.created/.test(t.escopos || '');
}
