/**
 * /api/atendimento-modelos — modelos de mensagem do WhatsApp oficial na tela de Atendimento (10/12).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * GET  ?chamado_id=   → modelos APROVADOS na Meta, ordenados pelos mais usados pela equipe
 *                       (`wa_modelos_uso`), com os rótulos de cada variável; e, se veio o chamado,
 *                       a janela de 24 h da conversa (texto livre grátis enquanto aberta).
 * POST { nome, variaveis[], botao_url?, chamado_id? | telefone + contato_nome }
 *      → envia o modelo. Com chamado: responde na conversa existente. Com telefone: ABRE conversa
 *        nova (o gatilho `wa_espelhar_no_chamado` cria o chamado). Grava a prova em `wa_mensagens`,
 *        pausa a IA 12 h (quem abriu foi a equipe) e soma +1 no uso do modelo.
 * Equipe só; o atendente (consultor) só alcança chamado do escopo dele — a leitura do chamado é
 * feita COM o token dele, pela RLS, não pela chave de serviço.
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

import { getUser } from './_auth.js';
import { MODELOS, WABA } from './_wa-modelos.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const ANON = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const GRAPH = 'https://graph.facebook.com/v21.0';
const ROLES_STAFF = ['admin', 'analista', 'advogado', 'consultor'];
const PAUSA_HUMANO_MS = 12 * 3600 * 1000;
const JANELA_MS = 24 * 3600 * 1000;
const ROTULOS = Object.fromEntries(MODELOS.filter((m) => m.rotulos).map((m) => [m.name, m.rotulos]));

async function sb(method, path, body, prefer, token) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: token ? ANON : SVC, Authorization: `Bearer ${token || SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

async function graph(caminho, corpo) {
  const r = await fetch(`${GRAPH}/${caminho}`, {
    method: corpo ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${(process.env.WA_TOKEN || '').trim()}`, 'Content-Type': 'application/json' },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || j.error) throw new Error(`Meta ${r.status}: ${j?.error?.error_user_msg || j?.error?.message || 'corpo ilegível'}`.slice(0, 220));
  return j;
}

const qtdVars = (texto) => new Set((String(texto || '').match(/\{\{(\d+)\}\}/g) || [])).size;
const preencher = (texto, vars) => String(texto || '').replace(/\{\{(\d+)\}\}/g, (_, n) => vars[Number(n) - 1] ?? `{{${n}}}`);

/** Modelo como a tela precisa: corpo, nº de variáveis, rótulos, botões (e se o link do botão tem variável). */
function paraTela(t, usos) {
  const corpo = (t.components || []).find((c) => c.type === 'BODY')?.text || '';
  const botoes = (t.components || []).find((c) => c.type === 'BUTTONS')?.buttons || [];
  const botaoUrl = botoes.find((b) => b.type === 'URL' && /\{\{1\}\}/.test(b.url || ''));
  const n = qtdVars(corpo);
  return {
    nome: t.name, categoria: t.category, corpo, variaveis: n,
    rotulos: (ROTULOS[t.name] || []).slice(0, n).concat(Array.from({ length: Math.max(0, n - (ROTULOS[t.name] || []).length) }, (_, i) => `Variável ${i + 1 + (ROTULOS[t.name] || []).length}`)),
    botoes: botoes.map((b) => b.text),
    botao_url: botaoUrl ? { base: String(botaoUrl.url).replace('{{1}}', ''), exemplo: String(botaoUrl.example?.[0] || '').replace(String(botaoUrl.url).replace('{{1}}', ''), '') } : null,
    usos: usos?.usos || 0, ultimo_em: usos?.ultimo_em || null,
  };
}

async function modelosAprovados() {
  const j = await graph(`${WABA}/message_templates?fields=name,status,category,components,language&limit=200`);
  return (j.data || []).filter((t) => t.status === 'APPROVED' && t.name !== 'hello_world');
}

export default async function handler(req, res) {
  if (!SB || !SVC || !ANON) { res.status(500).json({ error: 'Supabase não configurado' }); return; }
  if (!(process.env.WA_TOKEN || '').trim()) { res.status(503).json({ error: 'WhatsApp oficial não configurado (WA_TOKEN)' }); return; }
  const user = await getUser(req);
  if (!user) { res.status(401).json({ error: 'Não autenticado' }); return; }
  const tokenUsuario = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim();

  try {
    const [perfil] = (await sb('GET', `perfis?id=eq.${user.id}&select=role,nome`)) || [];
    if (!perfil || !ROLES_STAFF.includes(perfil.role)) { res.status(403).json({ error: 'Apenas equipe' }); return; }

    // Chamado só pelo token do usuário: a RLS decide se ele alcança (consultor = escopo de prospects).
    const chamadoVisivel = async (id) => {
      const [c] = (await sb('GET', `chamados?id=eq.${encodeURIComponent(id)}&select=id`, null, null, tokenUsuario)) || [];
      return !!c;
    };

    if (req.method === 'GET') {
      const [aprovados, usos] = await Promise.all([modelosAprovados(), sb('GET', 'wa_modelos_uso?select=nome,usos,ultimo_em')]);
      const mapa = Object.fromEntries((usos || []).map((u) => [u.nome, u]));
      const modelos = aprovados.map((t) => paraTela(t, mapa[t.name]))
        .sort((a, b) => b.usos - a.usos || String(b.ultimo_em || '').localeCompare(String(a.ultimo_em || '')) || a.nome.localeCompare(b.nome));
      let janela = null;
      const chamadoId = req.query?.chamado_id;
      if (chamadoId && await chamadoVisivel(chamadoId)) {
        const [conv] = (await sb('GET', `wa_conversas?chamado_id=eq.${encodeURIComponent(chamadoId)}&select=ultima_msg_deles_em,optout_em,canal&limit=1`)) || [];
        if (conv) {
          const ate = conv.ultima_msg_deles_em ? new Date(new Date(conv.ultima_msg_deles_em).getTime() + JANELA_MS) : null;
          janela = { aberta: !!ate && ate > new Date(), ate: ate?.toISOString() || null, optout: !!conv.optout_em, canal: conv.canal };
        }
      }
      res.status(200).json({ modelos, janela });
      return;
    }

    if (req.method !== 'POST') { res.status(405).json({ error: 'Método não permitido' }); return; }
    const { nome, variaveis = [], botao_url: botaoUrl, chamado_id: chamadoId, telefone: telBruto, contato_nome: contatoNome } = req.body || {};
    if (!nome) { res.status(400).json({ error: 'Escolha o modelo' }); return; }

    // Destino: conversa existente (pelo chamado) ou número novo.
    let telefone; let conv = null;
    if (chamadoId) {
      if (!await chamadoVisivel(chamadoId)) { res.status(403).json({ error: 'Chamado fora do seu atendimento' }); return; }
      [conv] = (await sb('GET', `wa_conversas?chamado_id=eq.${encodeURIComponent(chamadoId)}&select=telefone,canal,optout_em,chamado_id&limit=1`)) || [];
      if (!conv) { res.status(404).json({ error: 'Este chamado não está ligado a uma conversa de WhatsApp' }); return; }
      telefone = conv.telefone;
    } else {
      let d = String(telBruto || '').replace(/\D/g, '');
      if (d.length === 10 || d.length === 11) d = `55${d}`;
      if (!/^55\d{10,11}$/.test(d)) { res.status(400).json({ error: 'Número inválido — use DDD + número (ex.: 71 99999-9999)' }); return; }
      telefone = d;
      [conv] = (await sb('GET', `wa_conversas?telefone=eq.${telefone}&select=telefone,canal,optout_em,chamado_id&limit=1`)) || [];
      if (conv?.chamado_id && !await chamadoVisivel(conv.chamado_id)) { res.status(403).json({ error: 'Este número já está com outra equipe (cliente)' }); return; }
    }
    if (conv?.optout_em) { res.status(409).json({ error: 'Esta pessoa pediu para não receber mensagens (opt-out). Não envie.' }); return; }
    if (conv && conv.canal !== 'oficial') { res.status(409).json({ error: 'Esta conversa é do número QR; modelos só saem pelo número oficial.' }); return; }

    // O modelo é conferido na Meta AGORA (aprovado e com o número certo de variáveis).
    const t = (await modelosAprovados()).find((m) => m.name === nome);
    if (!t) { res.status(404).json({ error: 'Modelo não está aprovado na Meta' }); return; }
    const info = paraTela(t);
    const vars = (Array.isArray(variaveis) ? variaveis : []).map((v) => String(v ?? '').trim()).slice(0, info.variaveis);
    if (vars.length < info.variaveis || vars.some((v) => !v)) { res.status(400).json({ error: `Preencha os ${info.variaveis} campos do modelo` }); return; }
    if (vars.some((v) => /[\n\t]| {5,}/.test(v))) { res.status(400).json({ error: 'Campos do modelo não aceitam quebra de linha nem muitos espaços (regra da Meta)' }); return; }

    const components = [];
    if (vars.length) components.push({ type: 'body', parameters: vars.map((text) => ({ type: 'text', text })) });
    if (info.botao_url) {
      const sufixo = String(botaoUrl || info.botao_url.exemplo || '').trim();
      if (!sufixo) { res.status(400).json({ error: 'Informe o final do link do botão' }); return; }
      const idx = ((t.components || []).find((c) => c.type === 'BUTTONS')?.buttons || []).findIndex((b) => b.type === 'URL');
      components.push({ type: 'button', sub_type: 'url', index: String(idx), parameters: [{ type: 'text', text: sufixo }] });
    }
    const phoneId = (process.env.WA_PHONE_NUMBER_ID || '').trim();
    const env = await graph(`${phoneId}/messages`, {
      messaging_product: 'whatsapp', to: telefone, type: 'template',
      template: { name: t.name, language: { code: t.language || 'pt_BR' }, components },
    });
    const wamid = env?.messages?.[0]?.id;
    if (!wamid) throw new Error('Meta não devolveu o id da mensagem');

    // Prova e espelho no chamado.
    const agora = new Date();
    const texto = `${preencher(info.corpo, vars)}${info.botoes.length ? `\n\n[${info.botoes.join(' · ')}]` : ''}`;
    if (!conv) {
      await sb('POST', 'wa_conversas?on_conflict=telefone', { telefone, nome: String(contatoNome || '').trim() || null, canal: 'oficial', atualizado_em: agora.toISOString() }, 'resolution=ignore-duplicates,return=minimal');
    }
    let chamadoFinal = conv?.chamado_id || null;
    let chamadoMsgId = null;
    if (chamadoFinal) {
      const [st] = (await sb('GET', `chamados?id=eq.${chamadoFinal}&select=status`)) || [];
      if (st && st.status !== 'finalizado') {
        const [m] = (await sb('POST', 'chamados_mensagens', {
          chamado_id: chamadoFinal, autor_id: user.id, autor_nome: perfil.nome || 'Equipe', autor_tipo: 'atendente',
          remetente_role: perfil.role, conteudo: `📋 Modelo "${t.name}":\n${texto}`, canal: 'whatsapp',
        }, 'return=representation')) || [];
        chamadoMsgId = m?.id || null;
      }
    }
    // Sem chamado_msg_id o gatilho espelha (e cria o chamado se a conversa não tiver um aberto).
    await sb('POST', 'wa_mensagens?on_conflict=wamid', {
      wamid, telefone, canal: 'oficial', direcao: 'enviada', autor: 'equipe', tipo: 'template',
      texto: chamadoMsgId ? texto : `📋 Modelo "${t.name}" (${perfil.nome || 'equipe'}):\n${texto}`,
      ocorrido_em: agora.toISOString(), chamado_msg_id: chamadoMsgId,
    }, 'resolution=ignore-duplicates,return=minimal');
    await sb('PATCH', `wa_conversas?telefone=eq.${telefone}`, { ia_pausada_ate: new Date(agora.getTime() + PAUSA_HUMANO_MS).toISOString(), atualizado_em: agora.toISOString() }, 'return=minimal');
    if (!chamadoMsgId) {
      const [c2] = (await sb('GET', `wa_conversas?telefone=eq.${telefone}&select=chamado_id`)) || [];
      chamadoFinal = c2?.chamado_id || chamadoFinal;
    }
    let usos = null;
    try {
      const r = await fetch(`${SB}/rest/v1/rpc/wa_modelo_usado`, {
        method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_nome: t.name, p_por: user.id }), signal: AbortSignal.timeout(8000),
      });
      usos = r.ok ? await r.json() : null;
      if (!r.ok) console.warn('[atend-modelos] contagem de uso não gravada:', r.status);
    } catch (e) { console.warn('[atend-modelos] contagem de uso não gravada:', e?.message || e); }
    res.status(200).json({ ok: true, wamid, chamado_id: chamadoFinal, usos });
  } catch (e) {
    console.error('[atend-modelos]', e?.message || e);
    res.status(502).json({ error: String(e?.message || e).slice(0, 220) });
  }
}
