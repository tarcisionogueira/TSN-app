/**
 * GET /api/acesso-compra?c=<compra_id>&s=<selo> — botão do e-mail de acesso do produto (13/12).
 *
 * Conta sem senha própria (`senha_pendente`, checkout rápido): gera AGORA o link de senha do Supabase e manda
 * para /redefinir-senha, que abre a sessão e leva ao curso — o modal de boas-vindas pede a senha lá.
 * Conta com senha: vai direto ao curso (a tela de login aparece se a pessoa não estiver logada).
 * O selo é HMAC da compra (api/_acesso-produto.js): sem ele não se gera link de ninguém.
 */
export const config = { runtime: 'nodejs' };

import { createClient } from '@supabase/supabase-js';
import { checkRateLimit, getIP } from './_rate-limit.js';
import { seloValido, destinoDoProduto } from './_acesso-produto.js';

const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const APP_URL = process.env.APP_URL || 'https://www.bidprobrasil.com.br';
const H = { apikey: SVC, Authorization: `Bearer ${SVC}` };
const admin = SB && SVC ? createClient(SB, SVC, { auth: { autoRefreshToken: false, persistSession: false } }) : null;

function ir(res, destino) {
  res.setHeader('Cache-Control', 'no-store');
  res.writeHead(302, { Location: destino });
  return res.end();
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end();
  const login = () => ir(res, `${APP_URL}/#/login`);
  const rl = await checkRateLimit(`acesso-compra:${getIP(req)}`, 20, 600_000);
  if (!rl.ok || !admin) return login();

  const c = String(req.query?.c || '');
  if (!/^[0-9a-f-]{36}$/i.test(c) || !seloValido(c, req.query?.s)) return login();

  try {
    const rc = await fetch(`${SB}/rest/v1/compras_produtos?id=eq.${c}&select=user_id,produto_tipo,produto_id,status`, { headers: H });
    if (!rc.ok) throw new Error(`compra HTTP ${rc.status}`);
    const [compra] = await rc.json();
    if (!compra) return login();
    const destino = destinoDoProduto(compra.produto_tipo, compra.produto_id);
    const rp = await fetch(`${SB}/rest/v1/perfis?id=eq.${compra.user_id}&select=senha_pendente`, { headers: H });
    if (!rp.ok) throw new Error(`perfil HTTP ${rp.status}`);
    const [p] = await rp.json();
    if (compra.status !== 'ativo' || p?.senha_pendente !== true) return ir(res, `${APP_URL}/#${destino}`);

    const ru = await fetch(`${SB}/auth/v1/admin/users/${compra.user_id}`, { headers: H });
    if (!ru.ok) throw new Error(`usuario HTTP ${ru.status}`);
    const email = (await ru.json())?.email;
    const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email, options: { redirectTo: `${APP_URL}/#/redefinir-senha` } });
    const th = data?.properties?.hashed_token;
    if (error || !th) throw new Error(`generateLink: ${error?.message || 'sem hashed_token'}`);
    return ir(res, `${APP_URL}/#/redefinir-senha?th=${encodeURIComponent(th)}&tipo=recovery&destino=${encodeURIComponent(destino)}`);
  } catch (e) {
    console.error('[acesso-compra]', c, e?.message || e);
    return login();
  }
}
