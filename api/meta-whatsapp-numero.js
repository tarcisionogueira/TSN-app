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
 *   acao=perfil         SÓ LÊ o perfil público (foto, textos), o nome em análise e o pedido de selo (conta oficial)
 *   acao=perfil_foto    põe a logo (public/whatsapp-perfil.png) e preenche site/descrição SE estiverem vazios
 *   acao=perfil_textos  grava recado, descrição, e-mail e site de PERFIL (os mesmos dados do rodapé do site)
 *   acao=perfil_nome    pede à Meta o nome de exibição NOME (passa por análise)
 *   acao=nome_concluir  chamada 1x/dia pelo whatsapp-sdr-aprendizado-cron: nome aprovado só vale depois de registrar o número de novo, em até 14 dias
 *   acao=estado         lê o número
 * Lista FECHADA: só este número e esta WABA.
 */
export const config = { runtime: 'nodejs', maxDuration: 120 };

import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { isCronAuthorized } from './_auth.js';
import { enviarTextoOficial } from './_whatsapp-envio.js';
import { criarModelos, statusModelos } from './_wa-modelos.js';
import { custoDaMeta } from './_wa-custo.js';
import { graph } from './_wa-modelo-meta.js';

const GRAPH = 'https://graph.facebook.com/v21.0';
const WABA = '1864272558198743';
const CC = '55';
const NUMERO = '1151044959';
const NOME = 'BidPro Brasil'; // 15/12 (dono): só a marca, sem o nome pessoal
const FOTO = 'https://www.bidprobrasil.com.br/whatsapp-perfil.png';
// Perfil público (15/12, dono: "deve também aumentar a credibilidade"). Razão social, CNPJ e e-mail IGUAIS aos do Footer.jsx.
// Limites da Meta: about 139, description 512, address 256.
const PERFIL = {
  about: 'Imóveis e veículos de leilão: busca, análise e assessoria.',
  description: 'O BidPro Brasil ajuda você a encontrar e analisar imóveis e veículos de leilão antes de dar o lance.\n\n'
    + '• Busca de leilões em todo o Brasil\n• Relatórios de mercado e de documentos\n• Curso para quem está começando\n• Assessoria do lance à posse\n\n'
    + 'Nogueira Empreendimentos LTDA\nCNPJ 02.311.492/0001-61\n\nNunca pedimos senha nem código de verificação por aqui.',
  address: '', // 15/12 (dono): sem endereço no perfil; vazio apaga o que estava lá
  email: 'contato@bidprobrasil.com.br',
  websites: ['https://www.bidprobrasil.com.br'],
  vertical: 'PROF_SERVICES',
};
const CAMPOS_PERFIL = 'about,address,description,email,profile_picture_url,websites,vertical';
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

const lerPerfil = async (token) => ({
  perfil: await chamar('GET', `${PHONE_ID}/whatsapp_business_profile?fields=${CAMPOS_PERFIL}`, null, token),
  numero: await chamar('GET', `${PHONE_ID}?fields=verified_name,name_status,new_display_name,new_name_status,status`, null, token),
  selo: await chamar('GET', `${PHONE_ID}?fields=official_business_account,is_official_business_account`, null, token),
});

/** Foto pela Graph: sessão de upload no app → bytes → handle. Só a logo do nosso site. */
async function subirFoto(token) {
  const img = await fetch(FOTO, { signal: AbortSignal.timeout(15000) });
  if (!img.ok || !/^image\/png/.test(img.headers.get('content-type') || '')) return { erro: `logo: HTTP ${img.status} ${img.headers.get('content-type')}` };
  const bytes = Buffer.from(await img.arrayBuffer());
  const sessao = await chamar('POST', `${APP_ID}/uploads?file_length=${bytes.length}&file_type=image/png&file_name=whatsapp-perfil.png`, null, token);
  if (!sessao.ok?.id) return { erro: `sessão: ${sessao.erro || 'sem id'}` };
  const up = await fetch(`${GRAPH}/${sessao.ok.id}`, { method: 'POST', headers: { Authorization: `OAuth ${token}`, file_offset: '0' }, body: bytes, signal: AbortSignal.timeout(30000) });
  const j = await up.json().catch(() => null); // padrao-ok: corpo ilegível cai no erro abaixo
  return up.ok && j?.h ? { h: j.h } : { erro: `upload: HTTP ${up.status} ${j?.error?.message || j?.debug_info?.message || ''}` };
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

  // Preço por mensagem que a Meta cobrou (23/12). Fica no heartbeat 'wa_custo_meta'; o log do cron-manual é público, então só diz se leu.
  if (acao === 'custos') {
    const sb = async (m, p, b) => {
      const { data, error } = m === 'GET' ? await supabase.from('sistema_heartbeat').select('detalhe').eq('chave', 'wa_custo_meta') : await supabase.rpc('registrar_heartbeat', b);
      if (error) throw new Error(error.message);
      return data;
    };
    try { const c = await custoDaMeta({ graph, sb, waba: WABA, forcar: true }); return res.status(200).json({ acao, ok: true, categorias: Object.keys(c.precos).length }); }
    catch (e) { console.error('[meta-numero] custos:', e?.message || e); return res.status(502).json({ acao, error: String(e?.message || e).slice(0, 200) }); }
  }

  // Modelos de mensagem (10/12): criar os de api/_wa-modelos.js e ler o status da análise da Meta.
  // Resultado vai para o heartbeat PRÓPRIO 'meta_modelos' (o log do cron-manual é público).
  if (acao === 'modelos_criar' || acao === 'modelos_status') {
    const m = acao === 'modelos_criar' ? await criarModelos(chamar, WABA, token, String(req.query?.nome || '')) : await statusModelos(chamar, WABA, token);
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
  } else if (acao === 'perfil') {
    r = { ok: await lerPerfil(token) };
  } else if (acao === 'perfil_foto') {
    const antes = await chamar('GET', `${PHONE_ID}/whatsapp_business_profile?fields=${CAMPOS_PERFIL}`, null, token);
    const foto = antes.ok ? await subirFoto(token) : { erro: `não li o perfil atual: ${antes.erro}` };
    if (foto.erro) r = foto;
    else {
      const p = antes.ok.data?.[0] || {};
      r = await chamar('POST', `${PHONE_ID}/whatsapp_business_profile`, {
        messaging_product: 'whatsapp', profile_picture_handle: foto.h,
        ...(p.websites?.length ? {} : { websites: ['https://www.bidprobrasil.com.br'] }),
        ...(p.description ? {} : { description: 'Plataforma de leilões de imóveis e veículos, com busca, análise por inteligência artificial e assessoria para arrematar com segurança.' }),
      }, token);
      if (r.ok) r.ok = { ...r.ok, lido: await lerPerfil(token) }; // aceitar não é aplicar
    }
  } else if (acao === 'perfil_textos') {
    r = await chamar('POST', `${PHONE_ID}/whatsapp_business_profile`, { messaging_product: 'whatsapp', ...PERFIL }, token);
    if (r.ok) r.ok = { ...r.ok, lido: await lerPerfil(token) };
  } else if (acao === 'perfil_nome') {
    r = await chamar('POST', `${PHONE_ID}?new_display_name=${encodeURIComponent(NOME)}`, null, token);
    if (r.ok) r.ok = { ...r.ok, lido: await lerPerfil(token) };
  } else if (acao === 'nome_concluir') {
    const n = await chamar('GET', `${PHONE_ID}?fields=verified_name,new_display_name,new_name_status`, null, token);
    if (n.erro) r = n;
    else if (n.ok.verified_name === NOME || n.ok.new_display_name !== NOME || n.ok.new_name_status !== 'APPROVED') {
      // 21/12 (#718): sem este carimbo, o status do nome em análise só existia no painel da Meta — o banco mostrava a
      // última leitura manual (16/12) e "em análise há 5 dias" não se distinguia de "a rotina parou". Só o status, sem PIN.
      const situacao = n.ok.verified_name === NOME ? 'em uso' : n.ok.new_name_status || 'sem pedido';
      const { error: eHb } = await supabase.rpc('registrar_heartbeat', { p_chave: 'meta_nome', p_detalhe: JSON.stringify({ situacao, verified_name: n.ok.verified_name || null, new_display_name: n.ok.new_display_name || null }) });
      if (eHb) console.error('[meta-numero] carimbo meta_nome:', eHb.message);
      return res.status(200).json({ acao, ok: true, situacao });
    }
    else if (!estado.pin) r = { erro: 'nome aprovado, mas falta o PIN para registrar de novo' };
    else {
      r = await chamar('POST', `${PHONE_ID}/register`, { messaging_product: 'whatsapp', pin: estado.pin }, token);
      if (r.ok) r.ok = { ...r.ok, lido: await lerPerfil(token) };
    }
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
