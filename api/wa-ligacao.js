/**
 * /api/wa-ligacao — a EQUIPE liga para a pessoa pelo WhatsApp oficial, na tela de Atendimento (15/12, dono).
 * GET  ?chamado_id=  autorização da pessoa (lida AO VIVO na Meta) e gasto do mês
 * GET  ?id=          andamento da ligação (quem ligou consulta até ela terminar)
 * POST { acao:'pedir', chamado_id }       pede autorização (só na janela de 24 h: não usa modelo pago)
 * POST { acao:'ligar', chamado_id, sdp }  reserva o custo e disca
 * POST { acao:'encerrar', id }
 * POST { acao:'gravacao', id, mime }      devolve o endereço de envio do áudio (transcrição em wa-ligacao-resumo.js)
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

import { getUser } from './_auth.js';
import { pedidoRepetido, CORPO_REPETIDO } from './_pedido-unico.js';
import { graphLigacao, acaoNaLigacao, telefoneLigavel, lerPermissao, aplicarEvento, registrarNaConversa, enviarPedidoLigacao, liberadaAte, depoisDoPedido, TEXTO_PEDIDO } from './_wa-ligacao.js';
import { caminhoGravacao, enderecoDeEnvio } from './_wa-ligacao-resumo.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const ANON = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
const ROLES_STAFF = ['admin', 'analista', 'advogado', 'consultor'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function sb(method, path, body, prefer, { key = SVC, auth = SVC } = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method, headers: { apikey: key, Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

export default async function handler(req, res) {
  if (!['GET', 'POST'].includes(req.method)) { res.status(405).json({ error: 'Método não permitido' }); return; }
  if (!SB || !SVC || !ANON) { res.status(500).json({ error: 'Supabase não configurado' }); return; }
  if (!process.env.WA_TOKEN || !process.env.WA_PHONE_NUMBER_ID) { res.status(503).json({ error: 'WhatsApp oficial não configurado' }); return; }
  res.setHeader('Cache-Control', 'no-store');
  const user = await getUser(req);
  if (!user) { res.status(401).json({ error: 'Não autenticado' }); return; }
  if (req.method === 'POST' && await pedidoRepetido(req, 'wa-ligacao')) { res.status(409).json(CORPO_REPETIDO); return; }

  try {
    const [perfil] = (await sb('GET', `perfis?id=eq.${user.id}&select=role,nome`)) || [];
    if (!perfil || !ROLES_STAFF.includes(perfil.role)) { res.status(403).json({ error: 'Apenas equipe' }); return; }
    const b = req.method === 'POST' ? (req.body || {}) : {};
    const idLig = req.method === 'GET' ? req.query?.id : (['encerrar', 'gravacao'].includes(b.acao) ? b.id : null);

    if (idLig) {
      if (!UUID.test(idLig)) { res.status(400).json({ error: 'id inválido' }); return; }
      const [l] = (await sb('GET', `wa_ligacoes?id=eq.${idLig}&iniciada_por=eq.${user.id}&select=id,call_id,status,sdp_resposta,atendida_em,encerrada_em,duracao_s,custo,max_segundos,motivo`)) || [];
      if (!l) { res.status(404).json({ error: 'Ligação não encontrada' }); return; }
      if (req.method === 'GET') { const { call_id: _c, ...pub } = l; res.status(200).json(pub); return; }
      if (b.acao === 'gravacao') {
        if (!l.atendida_em) { res.status(409).json({ error: 'A ligação não foi atendida.' }); return; }
        const path = caminhoGravacao(l.id, String(b.mime || ''));
        // Uma gravação por ligação: depois de entregue, não reabre.
        const ok = await sb('PATCH', `wa_ligacoes?id=eq.${l.id}&or=(gravacao_status.is.null,gravacao_status.eq.enviando)&select=id`,
          { gravacao_status: 'enviando', gravacao_path: path, gravacao_em: new Date().toISOString() }, 'return=representation');
        if (!ok?.length) { res.status(409).json({ error: 'A gravação desta ligação já foi enviada.' }); return; }
        res.status(200).json({ url: await enderecoDeEnvio(path) });
        return;
      }
      if (l.encerrada_em) { res.status(200).json({ ok: true }); return; }
      await sb('PATCH', `wa_ligacoes?id=eq.${l.id}&encerrar_pedido_em=is.null`, { encerrar_pedido_em: new Date().toISOString() }, 'return=minimal');
      if (l.call_id) {
        const r = await acaoNaLigacao(l.call_id, 'terminate');
        if (r.erro) console.warn('[wa-ligacao] terminate:', r.erro);
      }
      // A duração (e o custo) vem do aviso de encerramento da Meta; se ele não chegar, o cron fecha.
      res.status(200).json({ ok: true });
      return;
    }

    const chamadoId = req.method === 'GET' ? req.query?.chamado_id : b.chamado_id;
    if (!UUID.test(String(chamadoId || ''))) { res.status(400).json({ error: 'chamado_id obrigatório' }); return; }
    // Com o token de QUEM pede: só liga no chamado que a própria pessoa enxerga (RLS).
    const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const [ch] = (await sb('GET', `chamados?id=eq.${chamadoId}&select=id,status,atendente_id`, null, null, { key: ANON, auth: token })) || [];
    if (!ch) { res.status(404).json({ error: 'Chamado não encontrado' }); return; }
    const [conv] = (await sb('GET', `wa_conversas?chamado_id=eq.${chamadoId}&select=telefone,canal,ultima_msg_deles_em,optout_em,ligacao_liberada_ate&limit=1`)) || [];
    if (!conv || conv.canal !== 'oficial') { res.status(409).json({ error: 'Só dá para ligar em conversa do WhatsApp oficial.' }); return; }
    if (!telefoneLigavel(conv.telefone)) { res.status(409).json({ error: 'Ligação liberada só para números do Brasil.' }); return; }
    const janela = Date.now() - (Date.parse(conv.ultima_msg_deles_em || '') || 0) < 24 * 3600 * 1000;

    if (req.method === 'GET') {
      const [p, gasto] = await Promise.all([graphLigacao('GET', `call_permissions?user_wa_id=${conv.telefone}`), sb('POST', 'rpc/wa_ligacao_gasto', {})]);
      const permissao = p.ok ? lerPermissao(p.ok) : null;
      if (!permissao) { res.status(502).json({ error: `Não consegui ler a autorização na Meta: ${p.erro || 'resposta sem status'}` }); return; }
      // A etiqueta "liberado" da fila acompanha a Meta (a pessoa pode ter tirado a autorização no aparelho dela).
      const ate = liberadaAte(permissao);
      if ((Date.parse(ate || '') || 0) !== (Date.parse(conv.ligacao_liberada_ate || '') || 0)) {
        await sb('PATCH', `wa_conversas?telefone=eq.${conv.telefone}`, { ligacao_liberada_ate: ate }, 'return=minimal')
          .catch((e) => console.warn('[wa-ligacao] etiqueta de liberado não atualizada:', e?.message || e));
      }
      // Disse "sim" por escrito e não tocou no botão: a janela explica por que ainda não libera (24/12).
      let porEscrito = null;
      if (permissao.status === 'no_permission') {
        try {
          const ult = await sb('GET', `wa_mensagens?telefone=eq.${conv.telefone}&select=direcao,tipo,texto,ocorrido_em,criado_em&order=criado_em.desc&limit=40`);
          const dp = depoisDoPedido(ult);
          if (dp?.resposta) porEscrito = { ...dp.resposta, orientada: dp.orientada };
        } catch (e) { console.warn('[wa-ligacao] resposta por escrito não conferida:', e?.message || e); }
      }
      res.status(200).json({ permissao, por_escrito: porEscrito, gasto, janela_aberta: janela, optout: !!conv.optout_em });
      return;
    }

    const assumir = async () => {
      const agora = new Date();
      await sb('PATCH', `wa_conversas?telefone=eq.${conv.telefone}`, { ia_pausada_ate: new Date(agora.getTime() + 12 * 3600 * 1000).toISOString(), atualizado_em: agora.toISOString() }, 'return=minimal');
      if (['aberto', 'aguardando_atendente', 'saudacao'].includes(ch.status)) {
        await sb('PATCH', `chamados?id=eq.${chamadoId}`, { status: 'em_atendimento', atendente_id: user.id, atendente_nome: perfil.nome, atualizado_em: agora.toISOString() }, 'return=minimal');
      }
    };

    if (b.acao === 'pedir') {
      if (conv.optout_em) { res.status(409).json({ error: 'A pessoa pediu para não receber mensagens ativas.' }); return; }
      if (!janela) { res.status(409).json({ error: 'A pessoa não escreve há mais de 24 h. Espere ela responder para pedir a autorização.' }); return; }
      const { wamid, erro } = await enviarPedidoLigacao(conv.telefone);
      if (!wamid) { res.status(502).json({ error: erro }); return; }
      // Daqui em diante o pedido JÁ saiu: falha de registro não pode virar "não foi enviado" (a pessoa pediria de novo).
      for (const f of [() => registrarNaConversa(sb, { chamadoId, telefone: conv.telefone, wamid, texto: `📞 Pedido de autorização para ligar: “${TEXTO_PEDIDO}”`, autorId: user.id, autorNome: perfil.nome }), assumir]) {
        await f().catch((e) => console.error('[wa-ligacao] pedido enviado, registro falhou:', e?.message || e));
      }
      res.status(200).json({ ok: true });
      return;
    }

    if (b.acao === 'ligar') {
      const sdp = String(b.sdp || '');
      if (!sdp.startsWith('v=0') || sdp.length > 20000) { res.status(400).json({ error: 'Áudio do navegador inválido.' }); return; }
      const rv = await sb('POST', 'rpc/wa_ligacao_reservar', { p_chamado: chamadoId, p_telefone: conv.telefone, p_user: user.id, p_nome: perfil.nome });
      if (!rv?.ok) {
        res.status(409).json({ codigo: rv?.motivo, error: rv?.motivo === 'teto' ? `Limite de ligações do mês atingido (R$ ${Number(rv.gasto).toFixed(2)} de R$ ${Number(rv.teto).toFixed(2)}).`
          : 'Já existe uma ligação em andamento com esta pessoa ou aberta por você.' });
        return;
      }
      const r = await graphLigacao('POST', 'calls', { messaging_product: 'whatsapp', to: conv.telefone, action: 'connect', session: { sdp_type: 'offer', sdp }, biz_opaque_callback_data: rv.id });
      const callId = r.ok?.calls?.[0]?.id;
      if (!callId) {
        // estimado quando não sei se a Meta discou: se discou, o aviso de conexão encerra e o de término corrige o custo.
        await aplicarEvento(sb, { tipo: 'falhou', id: rv.id, motivo: r.erro || 'sem id da ligação', estimado: r.incerto || !!r.ok });
        const semPermissao = r.code === 138006;
        res.status(semPermissao ? 409 : 502).json({ codigo: semPermissao ? 'sem_permissao' : null, error: semPermissao ? 'A pessoa ainda não autorizou a ligação.' : (r.erro || 'A Meta não confirmou a ligação.') });
        return;
      }
      await sb('PATCH', `wa_ligacoes?id=eq.${rv.id}&call_id=is.null`, { call_id: callId }, 'return=minimal')
        .catch((e) => console.error('[wa-ligacao] call_id não gravado (o aviso de conexão grava):', e?.message || e));
      await assumir().catch((e) => console.warn('[wa-ligacao] não assumi a conversa:', e?.message || e));
      res.status(200).json({ ok: true, id: rv.id, max_segundos: rv.max_segundos });
      return;
    }
    res.status(400).json({ error: 'ação inválida' });
  } catch (e) {
    console.error('[wa-ligacao]', e?.message || e);
    res.status(502).json({ error: 'Não consegui concluir. Tente de novo em instantes.' });
  }
}
