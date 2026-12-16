/**
 * /api/google-oauth — "Conectar Google": agenda + Google Meet com transcrição (16/12).
 *
 * POST (admin logado) → { url } da tela de consentimento do Google (state assinado, 15 min), ou, com
 *                       { acao: 'status' }, o estado da conexão (e-mail, permissões, último erro).
 * GET ?code&state     → retorno do Google: troca o code pelo refresh token, grava em `google_credencial` e
 *                       volta para o painel com ?google=ok (ou ?google=erro&motivo=...).
 *
 * ENVS (nomes; o repositório é público): GOOGLE_MEET_CLIENT_ID e GOOGLE_MEET_CLIENT_SECRET (cliente "BidPro Brasil - Web",
 * projeto da reimob); sem eles, usa GOOGLE_OAUTH_CLIENT_ID / _SECRET.
 * No Google Cloud, o cliente OAuth precisa ter este endereço em "URIs de redirecionamento autorizados", e a
 * "Google Meet REST API" precisa estar ativada no projeto.
 */
export const config = { runtime: 'nodejs', maxDuration: 20 };

import crypto from 'node:crypto';
import { getUser } from './_auth.js';
import { assinarState, lerState } from './ig-oauth.js';
import { ESCOPOS_GOOGLE, tokenGoogle, temEscopoMeet, clienteMeet } from './_google.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
// Cliente do Meet (GOOGLE_MEET_CLIENT_ID / _SECRET, projeto da reimob); sem ele, o antigo GOOGLE_OAUTH_*.
const CLI = clienteMeet();
const CLIENT_ID = CLI?.id;
const CLIENT_SECRET = CLI?.secret;
export const REDIRECT_URI = 'https://www.bidprobrasil.com.br/api/google-oauth';
const VOLTA = 'https://www.bidprobrasil.com.br/#/admin?aba=Equipe&sub=agenda';

async function sb(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

function voltar(res, ok, motivo) {
  const q = ok ? '&google=ok' : `&google=erro&motivo=${encodeURIComponent(String(motivo || 'falha').slice(0, 200))}`;
  res.writeHead(302, { Location: `${VOLTA}${q}` });
  res.end();
}

export default async function handler(req, res) {
  if (!SB || !SVC) return res.status(500).json({ error: 'Supabase não configurado' });

  if (req.method === 'POST') {
    const user = await getUser(req);
    if (!user) return res.status(401).json({ error: 'Não autenticado' });
    try {
      const [perfil] = (await sb('GET', `perfis?id=eq.${user.id}&select=role`)) || [];
      if (perfil?.role !== 'admin') return res.status(403).json({ error: 'Apenas admin' });
      if (!CLIENT_ID || !CLIENT_SECRET) return res.status(503).json({ error: 'GOOGLE_MEET_CLIENT_ID / _SECRET ausentes na Vercel' });

      if (req.body?.acao === 'status') {
        const [c] = (await sb('GET', 'google_credencial?id=eq.1&select=email,escopos,conectado_em,ultimo_erro,ultimo_erro_em')) || [];
        let token = null; let erroToken = null;
        try { token = await tokenGoogle(); } catch (e) { erroToken = String(e?.message || e); }
        return res.status(200).json({
          conectado: !!c, email: c?.email || null, conectado_em: c?.conectado_em || null,
          origem: token?.origem || null, meet: temEscopoMeet(token), erro: erroToken || c?.ultimo_erro || null,
          redirect_uri: REDIRECT_URI,
          // O ID do cliente não é segredo (vai na URL do Google): o início dele diz QUAL cliente a Vercel usa.
          client_id_inicio: CLIENT_ID.split('.')[0].slice(0, 17),
        });
      }

      const state = assinarState({ u: user.id, exp: Date.now() + 15 * 60 * 1000, n: crypto.randomBytes(8).toString('hex') });
      const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      u.searchParams.set('client_id', CLIENT_ID);
      u.searchParams.set('redirect_uri', REDIRECT_URI);
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('scope', ESCOPOS_GOOGLE.join(' '));
      u.searchParams.set('access_type', 'offline');
      u.searchParams.set('prompt', 'consent'); // sem isto o Google não devolve refresh token numa reconexão
      u.searchParams.set('include_granted_scopes', 'true');
      u.searchParams.set('state', state);
      return res.status(200).json({ url: u.toString(), redirect_uri: REDIRECT_URI });
    } catch (e) {
      console.error('[google-oauth] iniciar:', e?.message || e);
      return res.status(500).json({ error: String(e?.message || e).slice(0, 200) });
    }
  }

  if (req.method !== 'GET') return res.status(405).json({ error: 'Método não permitido' });
  const q = req.query || {};
  if (q.error) return voltar(res, false, `Google: ${q.error_description || q.error}`);
  if (!q.code) return res.status(200).json({ ok: true, service: 'google-oauth', redirect_uri: REDIRECT_URI, configurado: !!(CLIENT_ID && CLIENT_SECRET) });
  if (!lerState(q.state)) return voltar(res, false, 'link de conexão vencido ou inválido — clique em Conectar de novo');
  if (!CLIENT_ID || !CLIENT_SECRET) return voltar(res, false, 'GOOGLE_MEET_CLIENT_ID / _SECRET ausentes na Vercel');

  try {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: String(q.code), client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: REDIRECT_URI, grant_type: 'authorization_code' }),
      signal: AbortSignal.timeout(10000),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j?.access_token) return voltar(res, false, `troca do código: ${j?.error_description || j?.error || r.status}`);
    if (!j.refresh_token) return voltar(res, false, 'o Google não devolveu o acesso permanente — remova o acesso do app em myaccount.google.com/permissions e conecte de novo');
    if (!/meetings\.space\.created/.test(j.scope || '')) return voltar(res, false, 'a permissão do Google Meet não foi marcada — conecte de novo e marque todas as caixas');

    let email = null;
    try {
      const ru = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${j.access_token}` }, signal: AbortSignal.timeout(8000) });
      email = ru.ok ? (await ru.json().catch(() => null))?.email || null : null;
    } catch (e) { console.warn('[google-oauth] não li o e-mail da conta:', e?.message || e); }

    await sb('POST', 'google_credencial?on_conflict=id', {
      id: 1, refresh_token: j.refresh_token, escopos: j.scope || null, email,
      conectado_em: new Date().toISOString(), ultimo_erro: null, ultimo_erro_em: null,
    }, 'resolution=merge-duplicates,return=minimal');
    return voltar(res, true);
  } catch (e) {
    console.error('[google-oauth] retorno:', e?.message || e);
    return voltar(res, false, String(e?.message || e));
  }
}
