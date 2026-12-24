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
import { MODELO_AVALIACAO, resumirAvaliacoes } from './_palestra-avaliacao.js';
import { custoDaMeta } from './_wa-custo.js';
import { WABA } from './_wa-modelos.js';
import { graph, paraTela, modelosAprovados, preencher, enviarModelo, ofertasCampanhaAbertas, sufixoComOferta } from './_wa-modelo-meta.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const ANON = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const ROLES_STAFF = ['admin', 'analista', 'advogado', 'consultor'];
// Públicos do envio em lote (wa_publico no banco). Rótulo = o que a tela mostra.
export const PUBLICOS = {
  base: 'Todos os cadastrados com WhatsApp',
  pagantes: 'Clientes pagantes',
  homio: 'Leads da Homio (página de lançamento)',
  whatsapp: 'Quem já conversou no WhatsApp oficial',
  palestra: 'Quem participou da palestra',
};
// Quem opera CAMPANHAS e envio para público (10/12, dono: o Romualdo gerencia as campanhas no app de Atendimento).
export const PAPEIS_CAMPANHA = ['admin', 'consultor', 'analista'];
const PAUSA_HUMANO_MS = 12 * 3600 * 1000;
const JANELA_MS = 24 * 3600 * 1000;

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

    const podeCampanha = PAPEIS_CAMPANHA.includes(perfil.role);
    const rpc = async (fn, args) => {
      const r = await fetch(`${SB}/rest/v1/rpc/${fn}`, {
        method: 'POST', headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args), signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) throw new Error(`${fn} HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
      return r.json();
    };

    // BUSCAR UMA PESSOA (10/12): cadastro, lead da Homio ou quem já falou no WhatsApp.
    if (req.method === 'GET' && req.query?.buscar != null) {
      const termo = String(req.query.buscar || '').trim().slice(0, 80);
      if (termo.length < 3) { res.status(200).json({ contatos: [] }); return; }
      res.status(200).json({ contatos: (await rpc('wa_contatos_buscar', { p_termo: termo })) || [] });
      return;
    }
    // AVALIAÇÕES DA PALESTRA (23/12): notas e comentários por sessão, na tela de Campanhas.
    if (req.method === 'GET' && req.query?.avaliacoes) {
      if (!podeCampanha) { res.status(403).json({ error: 'Só o dono e a equipe de campanhas' }); return; }
      const linhas = (await sb('GET', 'palestra_avaliacoes?select=telefone,sessao,nota,comentario&order=criado_em.desc&limit=1000')) || [];
      const tels = [...new Set(linhas.filter((l) => l.comentario).map((l) => l.telefone))].slice(0, 200);
      const nomes = tels.length ? (await sb('GET', `wa_conversas?telefone=in.(${tels.map(encodeURIComponent).join(',')})&select=telefone,nome`)) || [] : [];
      const porTel = new Map(nomes.map((n) => [n.telefone, n.nome]));
      res.status(200).json({ sessoes: resumirAvaliacoes(linhas.map((l) => ({ ...l, nome: porTel.get(l.telefone) }))) });
      return;
    }
    // PRÉVIA DE PÚBLICO (dono e equipe de campanhas): quantos recebem e quantos o filtro de repetição tira.
    if (req.method === 'GET' && req.query?.publico) {
      if (!podeCampanha) { res.status(403).json({ error: 'Envio para um público é do dono e da equipe de campanhas' }); return; }
      const pub = String(req.query.publico);
      if (!PUBLICOS[pub]) { res.status(400).json({ error: 'Público desconhecido' }); return; }
      res.status(200).json(await rpc('wa_publico_previa', { p_publico: pub, p_campanha: req.query.campanha || null, p_modelo: String(req.query.modelo || '') }));
      return;
    }

    if (req.method === 'GET') {
      const [aprovados, usos, ofertas] = await Promise.all([modelosAprovados(), sb('GET', 'wa_modelos_uso?select=nome,usos,ultimo_em'), ofertasCampanhaAbertas()]);
      const mapa = Object.fromEntries((usos || []).map((u) => [u.nome, u]));
      // A tela pré-preenche o final do link com o exemplo: mostra já com o código da oferta aberta (#633).
      const modelos = aprovados.map((t) => {
        const m = paraTela(t, mapa[t.name]);
        if (m.botao_url) m.botao_url.exemplo = sufixoComOferta(m.botao_url.exemplo, ofertas);
        return m;
      })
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
      // Preço por mensagem do que a Meta cobrou por último; sem leitura a tela avisa que é estimativa.
      let custo = null;
      if (podeCampanha) {
        try { custo = await custoDaMeta({ graph, sb, waba: WABA }); }
        catch (e) { console.warn('[atend-modelos] custo da Meta ilegível (a tela mostra estimativa):', e?.message || e); }
      }
      res.status(200).json({ modelos, janela, custo });
      return;
    }

    if (req.method !== 'POST') { res.status(405).json({ error: 'Método não permitido' }); return; }
    if (req.body?.acao === 'cancelar_lote') {
      if (!podeCampanha) { res.status(403).json({ error: 'Só o dono e a equipe de campanhas' }); return; }
      const n = await rpc('wa_lote_cancelar', { p_id: Number(req.body.id) });
      res.status(200).json({ ok: true, cancelados: n });
      return;
    }
    if (req.body?.acao === 'campanha_ativa') {
      if (!podeCampanha) { res.status(403).json({ error: 'Só o dono e a equipe de campanhas' }); return; }
      const id = Number(req.body.id);
      const ativa = !!req.body.ativa;
      const patch = { ativa, atualizado_em: new Date().toISOString() };
      if (ativa && req.body.proximo_em) {
        const quando = new Date(req.body.proximo_em);
        if (!Number.isFinite(quando.getTime()) || quando.getTime() < Date.now() - 60_000) { res.status(400).json({ error: 'Escolha uma data futura para retomar' }); return; }
        patch.proximo_em = quando.toISOString();
      }
      const r = await sb('PATCH', `wa_campanhas?id=eq.${id}&select=id,ativa,proximo_em`, patch, 'return=representation');
      if (!r?.length) { res.status(404).json({ error: 'Campanha não encontrada' }); return; }
      if (ativa && !r[0].proximo_em) { res.status(400).json({ error: 'Campanha sem próxima data: informe quando retomar' }); return; }
      res.status(200).json({ ok: true, campanha: r[0] });
      return;
    }
    const { nome, variaveis = [], botao_url: botaoUrl, chamado_id: chamadoId, telefone: telBruto, contato_nome: contatoNome } = req.body || {};
    if (!nome) { res.status(400).json({ error: 'Escolha o modelo' }); return; }

    // ─── LOTE (10/12, dono): um modelo para um PÚBLICO. Grava a fila; quem envia é api/_wa-lotes.js (dentro do whatsapp-disparos-cron), aos poucos.
    if (req.body?.lote) {
      if (!podeCampanha) { res.status(403).json({ error: 'Envio para um público é do dono e da equipe de campanhas' }); return; }
      const { publico, campanha, agendar } = req.body.lote || {};
      if (!PUBLICOS[publico]) { res.status(400).json({ error: 'Escolha o público' }); return; }
      // "Você participou da palestra": só para quem participou.
      if (nome === MODELO_AVALIACAO && publico !== 'palestra') { res.status(400).json({ error: 'Este modelo diz "você participou da palestra": use o público "Quem participou da palestra".' }); return; }
      // abre_* = "você fez X no site": só vale para quem fez X. Num público inteiro seria mentira.
      if (/^abre_/.test(String(nome))) { res.status(400).json({ error: 'Modelos "abre_" falam de uma ação da pessoa (busca, cadastro…) e não servem para um público inteiro. Escolha um de lançamento ou reativação.' }); return; }
      const tl = (await modelosAprovados()).find((m) => m.name === nome);
      if (!tl) { res.status(404).json({ error: 'Modelo não está aprovado na Meta' }); return; }
      const il = paraTela(tl);
      const vl = (Array.isArray(variaveis) ? variaveis : []).map((v) => String(v ?? '').trim()).slice(0, il.variaveis);
      if (vl.length < il.variaveis || vl.some((v) => !v)) { res.status(400).json({ error: `Preencha os ${il.variaveis} campos (o nome é trocado pelo de cada pessoa; o que você digitar no nome vale para quem não tem nome)` }); return; }
      if (vl.some((v) => /[\n\t]| {5,}/.test(v))) { res.status(400).json({ error: 'Campos do modelo não aceitam quebra de linha nem muitos espaços (regra da Meta)' }); return; }
      const desc = `${PUBLICOS[publico]}${campanha ? ` · ${campanha}` : ''}`;
      // CAMPANHA (agendada e/ou repetida): grava a agenda; o whatsapp-disparos-cron cria o lote na hora marcada.
      if (agendar) {
        const quando = new Date(agendar.quando || Date.now());
        if (!Number.isFinite(quando.getTime()) || quando.getTime() < Date.now() - 5 * 60_000) { res.status(400).json({ error: 'A data da campanha já passou' }); return; }
        const repetir = agendar.repetir_dias == null || agendar.repetir_dias === '' ? null : Math.round(Number(agendar.repetir_dias));
        if (repetir != null && !(repetir >= 1 && repetir <= 90)) { res.status(400).json({ error: 'Repetição entre 1 e 90 dias' }); return; }
        const nomeCamp = String(agendar.nome || '').trim().slice(0, 80);
        if (!nomeCamp) { res.status(400).json({ error: 'Dê um nome à campanha' }); return; }
        const [c] = (await sb('POST', 'wa_campanhas?select=id,proximo_em', {
          nome: nomeCamp, modelo: tl.name, variaveis: vl, botao_url: botaoUrl || null, publico, campanha: campanha || null,
          publico_desc: desc, repetir_dias: repetir, proximo_em: quando.toISOString(), criado_por: user.id, criado_por_nome: perfil.nome || 'Equipe',
        }, 'return=representation')) || [];
        if (!c) throw new Error('campanha não gravada');
        res.status(200).json({ ok: true, campanha: c });
        return;
      }
      const r = await rpc('wa_lote_criar', {
        p_por: user.id, p_por_nome: perfil.nome || 'Equipe', p_modelo: tl.name, p_variaveis: vl, p_botao_url: botaoUrl || null,
        p_publico: publico, p_campanha: campanha || null, p_desc: desc,
      });
      res.status(200).json({ ok: true, lote: r });
      return;
    }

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
      telefone = await rpc('wa_tel_da_conversa', { p_tel: d });   // #707: a conversa pode estar sem o nono dígito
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

    if (info.botao_url && !String(botaoUrl || info.botao_url.exemplo || '').trim()) { res.status(400).json({ error: 'Informe o final do link do botão' }); return; }
    const wamid = await enviarModelo(telefone, t, vars, botaoUrl);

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
