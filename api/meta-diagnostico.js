/**
 * GET /api/meta-diagnostico — retrato SÓ DE LEITURA da Meta (04/12, pedido do dono):
 * verificação da empresa no(s) Business Manager(s), contas do WhatsApp Business e seus
 * números, e o estado da conta de anúncios do reembolso (#547).
 *
 * Por que grava no banco e não devolve na resposta: o repositório é PÚBLICO e esta rota é
 * chamada pelo workflow `cron-manual.yml`, cujo log também é público. Saldo, forma de
 * pagamento e números de telefone vão para `sistema_heartbeat` (chave `meta_diagnostico`,
 * RLS sem política = só service role). A resposta traz só quais passos funcionaram.
 *
 * Nada aqui escreve na Meta. Cada passo grava o seu erro por extenso (token sem permissão
 * é RESPOSTA útil — diz o que este token não enxerga —, não falha a esconder).
 */
export const config = { runtime: 'nodejs', maxDuration: 60 };

import { createClient } from '@supabase/supabase-js';
import { isCronAuthorized } from './_auth.js';

const GRAPH = `https://graph.facebook.com/${(process.env.META_GRAPH_VERSION || 'v21.0').trim()}`;
const BM_REIMOB = '306797656564225';
const CONTA_REEMBOLSO = 'act_1114056112873901';
const CAMPOS_NUMERO = 'id,display_phone_number,verified_name,status,code_verification_status,name_status,quality_rating,platform_type';
const CAMPOS_WABA = `id,name,account_review_status,business_verification_status,phone_numbers{${CAMPOS_NUMERO}}`;

// Remove o que nunca pode ir para o banco: o token aparece nas URLs de paginação.
function limpar(obj) {
  if (Array.isArray(obj)) return obj.map(limpar);
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'paging' || k === 'access_token') continue;
      out[k] = limpar(v);
    }
    return out;
  }
  return obj;
}

async function graph(caminho, token) {
  if (!token) return { erro: 'token ausente' };
  const sep = caminho.includes('?') ? '&' : '?';
  try {
    const r = await fetch(`${GRAPH}/${caminho}${sep}access_token=${encodeURIComponent(token)}`, {
      signal: AbortSignal.timeout(12000),
    });
    const j = await r.json().catch(() => null);
    // A Graph erra com corpo { error: {...} } — às vezes com HTTP 200 em lote; confere o corpo.
    if (!r.ok || !j || j.error) {
      const e = j?.error || {};
      return { erro: `HTTP ${r.status}: ${e.message || 'corpo ilegível'}`, code: e.code, subcode: e.error_subcode };
    }
    return { ok: limpar(j) };
  } catch (e) {
    return { erro: `rede: ${e?.message || e}` };
  }
}

export default async function handler(req, res) {
  if (!isCronAuthorized(req)) return res.status(401).json({ error: 'unauthorized' });

  const ads = (process.env.META_ADS_TOKEN || '').trim();
  const capi = (process.env.META_CAPI_TOKEN || '').trim();
  const wa = (process.env.WA_TOKEN || '').trim();
  const passos = {};
  // Sem expor o segredo: só tamanho e se tem a cara de token da Meta (começa com EAA).
  const brutoWa = process.env.WA_TOKEN;
  passos.wa_token_forma = { ok: { definido: brutoWa !== undefined, tamanho: (brutoWa || '').length, tamanho_sem_espacos: wa.length, formato_meta: wa.startsWith('EAA') } };

  passos.ads_me = await graph('me?fields=id,name', ads);
  passos.ads_permissoes = await graph('me/permissions', ads);
  passos.capi_me = await graph('me?fields=id,name', capi);
  passos.wa_me = await graph('me?fields=id,name', wa);
  passos.ads_businesses = await graph('me/businesses?fields=id,name,verification_status&limit=50', ads);
  // Portfólio e WhatsApp pedem business_management / whatsapp_business_management: o token
  // de anúncios (só ads_read) não enxerga (conferido 04/12). Usa o token do WhatsApp quando houver.
  const gestao = wa || ads;
  passos.wa_permissoes = await graph('me/permissions', wa);
  passos.wa_businesses = await graph('me/businesses?fields=id,name,verification_status&limit=50', wa);

  const bms = new Set([BM_REIMOB]);
  for (const b of [...(passos.ads_businesses.ok?.data || []), ...(passos.wa_businesses.ok?.data || [])]) bms.add(b.id);
  for (const bm of bms) {
    passos[`bm_${bm}`] = await graph(`${bm}?fields=id,name,verification_status,created_time`, gestao);
    passos[`bm_${bm}_wabas`] = await graph(`${bm}/owned_whatsapp_business_accounts?fields=${CAMPOS_WABA}&limit=50`, gestao);
    passos[`bm_${bm}_wabas_cliente`] = await graph(`${bm}/client_whatsapp_business_accounts?fields=${CAMPOS_WABA}&limit=50`, gestao);
  }

  // Sem business_management, as contas do WhatsApp vêm do próprio token: o debug_token lista
  // em granular_scopes os IDs (target_ids) de cada WABA que o token alcança.
  const dbg = await graph(`debug_token?input_token=${encodeURIComponent(wa)}`, wa);
  passos.wa_escopos = dbg.ok ? { ok: (dbg.ok.data?.granular_scopes || []).map((g) => ({ scope: g.scope, alvos: g.target_ids || [] })) } : dbg;
  const wabas = new Set();
  for (const g of passos.wa_escopos.ok || []) if (g.scope.startsWith('whatsapp')) for (const id of g.alvos) wabas.add(id);
  // 04/12: tentei remover o +55 75 8168-1348 por DELETE /{phone_number_id} (autorizado pelo
  // dono). A Graph respondeu "Unsupported delete request" — não existe exclusão de número por
  // API; só pela tela (Contas de mensagens → Remover). A rota voltou a ser só leitura.

  // IDs informados à mão (?waba=1,2): sem business_management a Meta não lista as WABAs.
  for (const id of String(req.query?.waba || '').split(',')) if (/^\d{6,20}$/.test(id.trim())) wabas.add(id.trim());
  for (const id of wabas) passos[`waba_${id}`] = await graph(`${id}?fields=${CAMPOS_WABA}`, wa);

  passos.conta_reembolso = await graph(
    `${CONTA_REEMBOLSO}?fields=name,account_status,disable_reason,balance,amount_spent,currency,spend_cap,funding_source_details,business,is_prepay_account`,
    ads,
  );
  passos.conta_reembolso_atividades = await graph(
    `${CONTA_REEMBOLSO}/activities?fields=event_type,event_time,translated_event_type,extra_data&limit=40`,
    ads,
  );
  passos.ads_contas = await graph('me/adaccounts?fields=id,name,account_status,balance,currency,business&limit=50', ads);
  // 11/12 (dono: "os destinos de cada uma, se vai para a página do lançamento ou para o WhatsApp"): anúncios
  // ATIVOS da conta de tráfego com o destino do criativo (link, CTA, WhatsApp) e o objetivo da campanha.
  const CONTA_TRAFEGO = (process.env.META_AD_ACCOUNT_ID || 'act_702903610061448').trim();
  // 11/12 (dono: "quanto ainda temos de caixa"): saldo da conta de tráfego. Pré-paga: o que sobra aparece em
  // funding_source_details (texto da Meta, "Saldo disponível"); pós-paga: `balance` é o que se deve.
  const actTrafego = CONTA_TRAFEGO.startsWith('act_') ? CONTA_TRAFEGO : `act_${CONTA_TRAFEGO}`;
  passos.conta_trafego = await graph(
    `${actTrafego}?fields=name,account_status,disable_reason,balance,amount_spent,spend_cap,currency,is_prepay_account,funding_source_details`,
    ads,
  );
  passos.conta_trafego_gasto_mes = await graph(`${actTrafego}/insights?fields=spend&date_preset=this_month`, ads);
  passos.anuncios_ativos = await graph(
    `${CONTA_TRAFEGO.startsWith('act_') ? CONTA_TRAFEGO : `act_${CONTA_TRAFEGO}`}/ads?fields=name,effective_status,campaign{name,objective,effective_status},adset{name,destination_type,optimization_goal},creative{name,call_to_action_type,object_story_spec{link_data{link,call_to_action},video_data{call_to_action}},asset_feed_spec{link_urls,call_to_action_types}}&effective_status=${encodeURIComponent('["ACTIVE"]')}&limit=50`,
    ads,
  );

  const resumo = Object.fromEntries(Object.entries(passos).map(([k, v]) => [k, v.ok ? 'ok' : v.erro]));
  const supabase = createClient(
    process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL,
    process.env.SUPABASE_SERVICE_KEY,
  );
  const { error } = await supabase.rpc('registrar_heartbeat', {
    p_chave: 'meta_diagnostico',
    p_detalhe: JSON.stringify({ em: new Date().toISOString(), passos }),
  });
  if (error) return res.status(500).json({ error: `não gravou: ${error.message}` });

  // Só o veredito de cada passo — os erros da Graph não carregam dado da conta.
  return res.status(200).json({ gravado: 'sistema_heartbeat.meta_diagnostico', passos: Object.keys(resumo), falhas: Object.values(resumo).filter((v) => v !== 'ok').length });
}
