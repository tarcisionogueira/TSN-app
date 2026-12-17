/**
 * ENTREGA DE MENSAGEM DA EQUIPE PELO WHATSAPP — uma porta só (16/12).
 *
 * Duas entradas usam esta mesma função:
 *  - a tela de Atendimento (`api/atendimento-whatsapp.js`), com a sessão de quem está logado;
 *  - a FILA `wa_envio_equipe` (lida pelo `relatorio-fila-cron`, 5 em 5 min), para a equipe mandar mensagem
 *    sem abrir a tela — o dono pediu em 16/12 ("manda mensagem para o Geovane e o Fernando agora") e a sessão do
 *    Claude não tem login. O pedido entra por `wa_envio_equipe_pedir()` (SECURITY DEFINER, só service_role/postgres),
 *    que grava a mensagem no chamado como 'atendente' E o item na fila, numa transação.
 *
 * Mesmas garantias da tela: não manda duas vezes (wa_mensagens.chamado_msg_id), respeita a janela de 24 h da API
 * oficial (fora dela devolve `fora_janela` sem tentar), pausa a IA 12 h e registra a prova em wa_mensagens.
 * `pedirLigacao` manda, depois do texto, o pedido oficial de autorização de ligação (só canal oficial).
 */
import { enviarTextoWhatsapp, faltaParaEnviar, canalDaConversa, regrasDoCanal } from './_whatsapp-envio.js';
import { pedirLigacaoAutomatico, graphLigacao, TEXTO_PEDIDO } from './_wa-ligacao.js';

const SB = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const PAUSA_HUMANO_MS = 12 * 3600 * 1000;
export const JANELA_MS = 24 * 3600 * 1000;   // mesma régua do whatsapp-responder.js

export async function sbEquipe(method, path, body, prefer) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`PostgREST ${r.status} em ${path.split('?')[0]}: ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

/**
 * Entrega a mensagem `mensagemId` (já gravada no chamado, autor_tipo 'atendente').
 * Devolve { ok, wamid?, repetido?, http, codigo?, erro? } — nunca lança por regra de negócio; lança só se o banco cair.
 */
export async function entregarMensagemEquipe({ chamadoId, mensagemId, pedirLigacao = false }, sb = sbEquipe) {
  const [msg] = (await sb('GET', `chamados_mensagens?id=eq.${encodeURIComponent(mensagemId)}&chamado_id=eq.${encodeURIComponent(chamadoId)}&select=id,conteudo,autor_tipo`)) || [];
  if (!msg || msg.autor_tipo !== 'atendente') return { ok: false, http: 404, codigo: 'sem_mensagem', erro: 'Mensagem do atendente não encontrada neste chamado' };
  const [conv] = (await sb('GET', `wa_conversas?chamado_id=eq.${encodeURIComponent(chamadoId)}&select=telefone,canal,ultima_msg_deles_em,chamado_id,optout_em&limit=1`)) || [];
  if (!conv) return { ok: false, http: 404, codigo: 'sem_conversa', erro: 'Este chamado não está ligado a uma conversa de WhatsApp' };
  if (conv.optout_em) return { ok: false, http: 409, codigo: 'optout', erro: 'A pessoa pediu para sair: não enviamos.' };
  // Sai pelo número por onde a pessoa falou (QR ou oficial — 29/11).
  const canal = canalDaConversa(conv);
  const falta = faltaParaEnviar(canal);
  if (falta.length) return { ok: false, http: 503, codigo: 'nao_configurado', erro: `WhatsApp (${canal}) não configurado (faltam: ${falta.join(', ')})` };

  // Já entregue (duplo clique / reenvio): não manda duas vezes.
  const [ja] = (await sb('GET', `wa_mensagens?chamado_msg_id=eq.${encodeURIComponent(mensagemId)}&select=wamid&limit=1`)) || [];
  if (ja) return { ok: true, http: 200, wamid: ja.wamid, repetido: true };

  // Janela de 24 h (14/12, arena): fora dela a Meta RECUSA texto livre. Sem `ultima_msg_deles_em` não dá para provar
  // que está aberta → trata como fechada (falha fechada).
  if (regrasDoCanal(canal).janela24h) {
    const ult = Date.parse(conv.ultima_msg_deles_em || '');
    if (!Number.isFinite(ult) || Date.now() - ult > JANELA_MS) {
      return { ok: false, http: 409, codigo: 'fora_janela', erro: 'Janela de 24 h fechada: a pessoa não escreve há mais de 24 h. Texto livre a Meta recusa — use um Modelo da Meta.' };
    }
  }

  const texto = String(msg.conteudo || '').trim();
  if (!texto || texto === '[anexo]') return { ok: false, http: 400, codigo: 'sem_texto', erro: 'Por enquanto só texto sai pelo WhatsApp — escreva a mensagem (anexo fica no chamado).' };

  let wamid;
  try { wamid = await enviarTextoWhatsapp(conv.telefone, texto, { canal }); }
  catch (e) { return { ok: false, http: 502, codigo: 'provedor', erro: String(e?.message || e).slice(0, 200) }; }

  const agora = new Date();
  await sb('POST', 'wa_mensagens?on_conflict=wamid', {
    wamid, telefone: conv.telefone, canal, direcao: 'enviada', autor: 'equipe', texto, ocorrido_em: agora.toISOString(), chamado_msg_id: msg.id,
  }, 'resolution=ignore-duplicates,return=minimal');
  await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(conv.telefone)}`, {
    ia_pausada_ate: new Date(agora.getTime() + PAUSA_HUMANO_MS).toISOString(), atualizado_em: agora.toISOString(),
  }, 'return=minimal');

  // O texto já saiu: falha no pedido de ligação vira campo do retorno, não desfaz a entrega.
  let ligacao = null;
  if (pedirLigacao && canal === 'oficial') {
    try { ligacao = await pedirLigacaoAutomatico(sb, { ...conv, canal }, graphLigacao, Date.now(), TEXTO_PEDIDO) || 'nao_se_aplica'; }
    catch (e) { ligacao = `erro: ${String(e?.message || e).slice(0, 150)}`; console.error('[wa-envio-equipe] pedido de ligação falhou:', e?.message || e); }
  }
  return { ok: true, http: 200, wamid, ...(ligacao ? { ligacao } : {}) };
}

/** Lê a fila e entrega o que estiver pendente (até `limite` por passada). Chamado pelo relatorio-fila-cron. */
export async function entregarFilaEquipe({ limite = 5 } = {}, sb = sbEquipe) {
  const itens = (await sb('POST', 'rpc/wa_envio_equipe_pegar', { p_limite: limite })) || [];
  const resumo = [];
  for (const it of itens) {
    let r;
    try { r = await entregarMensagemEquipe({ chamadoId: it.chamado_id, mensagemId: it.mensagem_id, pedirLigacao: it.pedir_ligacao }, sb); }
    catch (e) { r = { ok: false, codigo: 'banco', erro: String(e?.message || e).slice(0, 200) }; }
    // Definitivo: entregue, ou recusa que tentar de novo não muda (janela fechada, opt-out, sem conversa).
    const definitivo = r.ok || ['fora_janela', 'optout', 'sem_conversa', 'sem_mensagem', 'sem_texto'].includes(r.codigo);
    const status = r.ok ? 'enviado' : (definitivo || it.tentativas >= 3 ? 'falhou' : 'pendente');
    const fim = await sb('PATCH', `wa_envio_equipe?id=eq.${it.id}&select=id`, {
      status, wamid: r.wamid || null, erro: r.ok ? null : `${r.codigo}: ${r.erro}`, ligacao: r.ligacao || null,
      enviado_em: status === 'pendente' ? null : new Date().toISOString(),
    }, 'return=representation');
    if (!fim?.length) console.error('[wa-envio-equipe] desfecho não gravou', it.id, status);
    resumo.push({ id: it.id, status, ...(r.ligacao ? { ligacao: r.ligacao } : {}), ...(r.ok ? {} : { erro: r.codigo }) });
  }
  return resumo;
}
