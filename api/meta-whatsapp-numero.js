/**
 * GET /api/meta-whatsapp-numero?acao=... — inclusão do número oficial (11) 5296-0405 na API do
 * WhatsApp pela Graph (05/12, pedido do dono: "faça a inclusão"). Guard: x-cron-secret.
 *
 * Por que pela API: o token do usuário do sistema (WA_TOKEN) tem whatsapp_business_management,
 * mas não business_management — então não cria conta (WABA) nova; o número entra na WABA
 * "Equipe Tarcísio Nogueira" (1594629000951396), a única do portfólio que o token enxerga.
 *
 * Passos (um por chamada, cada resultado gravado em sistema_heartbeat 'meta_numero' — o log do
 * workflow cron-manual é público, por isso a resposta não traz dado):
 *   acao=criar          POST /{waba}/phone_numbers  (cc, número, nome de exibição)
 *   acao=pedir_codigo   POST /{numero}/request_code (VOICE — a BR DID não recebe SMS)
 *   acao=verificar&codigo=NNNNNN   POST /{numero}/verify_code
 *   acao=registrar      POST /{numero}/register (PIN de 2 etapas gerado aqui e guardado no banco)
 *   acao=assinar        POST /{waba}/subscribed_apps (webhook do app nesta WABA)
 *   acao=estado         lê o número
 * Lista FECHADA: só este número e esta WABA.
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { isCronAuthorized } from './_auth.js';

const GRAPH = 'https://graph.facebook.com/v21.0';
const WABA = '1594629000951396';
const CC = '55';
const NUMERO = '1152960405';
const NOME = 'Tarcísio Nogueira Leilões';

const supabase = createClient(
  process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY,
);

async function chamar(metodo, caminho, corpo, token) {
  try {
    const r = await fetch(`${GRAPH}/${caminho}`, {
      method: metodo,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: corpo ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || j.error) {
      const e = j?.error || {};
      return { erro: `HTTP ${r.status}: ${e.error_user_msg || e.message || 'corpo ilegível'}`, code: e.code, subcode: e.error_subcode };
    }
    return { ok: j };
  } catch (e) {
    return { erro: `rede: ${e?.message || e}` };
  }
}

async function lerEstado() {
  const { data, error } = await supabase.from('sistema_heartbeat').select('detalhe').eq('chave', 'meta_numero').maybeSingle();
  if (error) throw new Error(`não leu o estado: ${error.message}`);
  try { return JSON.parse(data?.detalhe || '{}'); } catch { return {}; } // padrao-ok: detalhe ilegível = começar do zero
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) return res.status(401).json({ error: 'unauthorized' });
  const token = (process.env.WA_TOKEN || '').trim();
  if (!token) return res.status(500).json({ error: 'WA_TOKEN ausente' });

  let estado;
  try { estado = await lerEstado(); } catch (e) { return res.status(500).json({ error: e.message }); }
  const acao = String(req.query?.acao || 'estado');
  let r;

  if (acao === 'criar') {
    r = await chamar('POST', `${WABA}/phone_numbers`, { cc: CC, phone_number: NUMERO, verified_name: NOME }, token);
    if (r.ok?.id) estado.phone_number_id = r.ok.id;
  } else if (!estado.phone_number_id && acao !== 'estado' && acao !== 'assinar') {
    r = { erro: 'número ainda não criado (rode acao=criar)' };
  } else if (acao === 'pedir_codigo') {
    r = await chamar('POST', `${estado.phone_number_id}/request_code`, { code_method: 'VOICE', language: 'pt_BR' }, token);
  } else if (acao === 'verificar') {
    const codigo = String(req.query?.codigo || '').replace(/\D/g, '');
    r = codigo.length === 6
      ? await chamar('POST', `${estado.phone_number_id}/verify_code`, { code: codigo }, token)
      : { erro: 'código precisa ter 6 dígitos' };
  } else if (acao === 'registrar') {
    estado.pin = estado.pin || String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    r = await chamar('POST', `${estado.phone_number_id}/register`, { messaging_product: 'whatsapp', pin: estado.pin }, token);
  } else if (acao === 'assinar') {
    r = await chamar('POST', `${WABA}/subscribed_apps`, null, token);
  } else {
    r = estado.phone_number_id
      ? await chamar('GET', `${estado.phone_number_id}?fields=id,display_phone_number,verified_name,status,code_verification_status,name_status,platform_type`, null, token)
      : { ok: 'nada criado ainda' };
  }

  estado.historico = [...(estado.historico || []).slice(-19), { em: new Date().toISOString(), acao, ...r }];
  const { error } = await supabase.rpc('registrar_heartbeat', { p_chave: 'meta_numero', p_detalhe: JSON.stringify(estado) });
  if (error) return res.status(500).json({ error: `não gravou: ${error.message}` });
  return res.status(200).json({ acao, ok: !r.erro });
}
