/**
 * GET /api/meta-whatsapp-numero?acao=... — ativação do número oficial na API do WhatsApp pela Graph.
 * Guard: x-cron-secret.
 *
 * 10/12: o número é o (11) 5104-4959, adicionado pelo dono no Gerenciador do WhatsApp na WABA
 * "BM - Reimob Imobiliária" (1864272558198743), já verificado por código na tela (status Pendente
 * = falta o register). O usuário do sistema do WA_TOKEN foi atribuído a essa WABA com acesso total.
 * Antes (05–09/12) esta rota mirava o 5296-0405 na WABA "Equipe" (app do celular), que recusa número
 * da Cloud API (3095008) — e o 5296-0405 segue bloqueado por excesso de códigos (#3441115).
 *
 * Passos (um por chamada, cada resultado gravado em sistema_heartbeat 'meta_numero' — o log do
 * workflow cron-manual é público, por isso a resposta não traz dado):
 *   acao=criar          POST /{waba}/phone_numbers  (cc, número, nome de exibição)
 *   acao=pedir_codigo   POST /{numero}/request_code (VOICE — a BR DID não recebe SMS)
 *   acao=verificar&codigo=NNNNNN   POST /{numero}/verify_code
 *   acao=registrar      POST /{numero}/register (PIN de 2 etapas gerado aqui e guardado no banco)
 *   acao=assinar        POST /{waba}/subscribed_apps (webhook do app nesta WABA)
 *   acao=webhook_app    POST /{app}/subscriptions (callback + WA_VERIFY_TOKEN, campo messages), com o
 *                       token do app (id|segredo). Feito pela Graph porque o painel novo de casos de
 *                       uso não abre a tela de webhooks do WhatsApp (10/12).
 *   acao=teste_envio    responde, pela Cloud API, a ÚLTIMA mensagem recebida no canal oficial
 *                       (só se ela tiver menos de 24 h — fora da janela a Meta exige template).
 *                       Sem parâmetro de destino de propósito: o log do cron-manual é público.
 *   acao=ligacoes       SÓ LÊ o que a Meta exige para ligação: limite de mensagens (mínimo 2.000/dia) e as configurações
 *                       de chamada. Não liga nada: sem tela para atender, o botão de ligar tocaria no vazio.
 *   acao=ligacoes_ativar     liga a chamada ATIVA: botão de ligar oculto, ninguém liga para nós (15/12, dono). Exige `calls` no webhook.
 *   acao=ligacoes_desativar  desliga as chamadas do número
 *   acao=estado         lê o número
 * Lista FECHADA: só este número e esta WABA.
 */
export const config = { runtime: 'nodejs', maxDuration: 120 };

import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { isCronAuthorized } from './_auth.js';
import { enviarTextoOficial } from './_whatsapp-envio.js';
import { criarModelos, statusModelos } from './_wa-modelos.js';

const GRAPH = 'https://graph.facebook.com/v21.0';
const WABA = '1864272558198743';
const CC = '55';
const NUMERO = '1151044959';
const NOME = 'BidPro Brasil - Tarcisio Nogueira';
const PHONE_ID = '1524081597449845';
const APP_ID = '1533306125147104'; // BidPro - Atendimento
const CALLBACK = 'https://www.bidprobrasil.com.br/api/whatsapp-webhook'; // criado na tela em 10/12 (Gerenciador → Números de telefone)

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
  // Estado de outro número (o 5296-0405 de 05/12) não serve: PIN e id são por número.
  if (estado.phone_number_id !== PHONE_ID) estado = { phone_number_id: PHONE_ID, historico: estado.historico || [] };
  const acao = String(req.query?.acao || 'estado');
  let r;

  // Modelos de mensagem (10/12): criar os de api/_wa-modelos.js e ler o status da análise da Meta.
  // Resultado vai para o heartbeat PRÓPRIO 'meta_modelos' (o log do cron-manual é público).
  if (acao === 'modelos_criar' || acao === 'modelos_status') {
    const m = acao === 'modelos_criar' ? await criarModelos(chamar, WABA, token) : await statusModelos(chamar, WABA, token);
    const { error: eM } = await supabase.rpc('registrar_heartbeat', { p_chave: 'meta_modelos', p_detalhe: JSON.stringify({ em: new Date().toISOString(), acao, ...m }) });
    if (eM) return res.status(500).json({ error: `não gravou: ${eM.message}` });
    return res.status(200).json({ acao, ok: !m.erro });
  }

  if (acao === 'webhook_app') {
    const verify = (process.env.WA_VERIFY_TOKEN || '').trim();
    const segredos = [process.env.WA_APP_SECRET, process.env.IG_APP_SECRET].map((v) => (v || '').trim()).filter(Boolean);
    if (!verify || !segredos.length) {
      r = { erro: `falta ${!verify ? 'WA_VERIFY_TOKEN' : 'WA_APP_SECRET/IG_APP_SECRET'}` };
    } else {
      // O segredo certo é o do app 1533306125147104; tenta cada um e guarda o motivo de cada recusa.
      const tentativas = [];
      for (const seg of segredos) {
        r = await chamar('POST', `${APP_ID}/subscriptions`, {
          object: 'whatsapp_business_account', callback_url: CALLBACK, verify_token: verify,
          // 10/12 (arena): além das mensagens, os FREIOS — qualidade do número, status/qualidade e
          // reclassificação de modelo e alertas da conta (o webhook grava em wa_eventos_conta).
          fields: 'messages,message_template_status_update,message_template_quality_update,template_category_update,phone_number_quality_update,account_alerts,account_update,calls',
        }, `${APP_ID}|${seg}`);
        if (r.ok) break;
        tentativas.push(r.erro);
      }
      if (!r.ok) r = { erro: tentativas.join(' | ') };
      else r.ok = { ...r.ok, lido: (await chamar('GET', `${APP_ID}/subscriptions`, null, `${APP_ID}|${segredos[0]}`)).ok || null };
    }
  } else if (acao === 'teste_envio') {
    const { data: ult, error: eUlt } = await supabase.from('wa_mensagens').select('telefone, ocorrido_em')
      .eq('canal', 'oficial').eq('direcao', 'recebida').order('ocorrido_em', { ascending: false }).limit(1).maybeSingle();
    if (eUlt) r = { erro: `não leu wa_mensagens: ${eUlt.message}` };
    else if (!ult) r = { erro: 'nenhuma mensagem recebida no canal oficial' };
    else if (Date.now() - new Date(ult.ocorrido_em).getTime() > 23.5 * 3600 * 1000) r = { erro: 'última mensagem fora da janela de 24 h' };
    else {
      try {
        const env = await enviarTextoOficial(ult.telefone, 'Teste do BidPro Brasil: mensagem recebida e respondida pela API oficial do WhatsApp. ✅', { token, phoneId: PHONE_ID });
        r = { ok: { enviado: true, final: String(ult.telefone).slice(-4), retorno: env ?? null } };
      } catch (e) {
        r = { erro: `envio: ${e?.message || e}` };
      }
    }
  } else if (acao === 'ligacoes_ativar' || acao === 'ligacoes_desativar') {
    const calling = acao === 'ligacoes_ativar'
      ? { status: 'ENABLED', call_icon_visibility: 'DISABLE_ALL', callback_permission_status: 'DISABLED', call_permission_mode: 'ALLOW_APPROVED_PERMISSION_ONLY' }
      : { status: 'DISABLED' };
    r = await chamar('POST', `${PHONE_ID}/settings`, { calling }, token);
    // Aceitar não é aplicar: lê de volta o que ficou valendo.
    if (r.ok) r.ok = { ...r.ok, lido: await chamar('GET', `${PHONE_ID}/settings`, null, token) };
  } else if (acao === 'ligacoes') {
    const limite = await chamar('GET', `${PHONE_ID}?fields=whatsapp_business_manager_messaging_limit,quality_rating`, null, token);
    const ajustes = await chamar('GET', `${PHONE_ID}/settings`, null, token);
    const conta = await chamar('GET', `${WABA}?fields=currency,primary_funding_id`, null, token);
    if (conta.ok) conta.ok = { currency: conta.ok.currency || null, tem_pagamento: !!conta.ok.primary_funding_id };
    r = limite.ok || ajustes.ok ? { ok: { limite, ajustes, conta } } : { erro: `limite: ${limite.erro} | ajustes: ${ajustes.erro}` };
  } else if (acao === 'criar') {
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
