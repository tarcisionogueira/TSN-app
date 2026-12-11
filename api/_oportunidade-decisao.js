/**
 * Decisão do cliente sobre uma oportunidade selecionada pela equipe — UM caminho para os dois canais (12/12):
 * a tela inicial (api/minhas-oportunidades.js) e o botão do WhatsApp (api/_oportunidade-wa.js). Antes a regra
 * morava dentro da rota; duplicá-la no WhatsApp faria as duas divergirem no primeiro ajuste.
 *
 * Quem chama já conferiu que `linha` é do cliente. Aqui: estado do lote, PATCH atômico (status=selecionada),
 * reunião na fila se aprovou, log no 360 e e-mail à equipe. Devolve { ok, status?, recibo?, erro?, http? }.
 */
import { logAtividade } from './_atividade.js';
import { sb, lerLista, emailAEquipeOportunidade } from './_atendimento-canal.js';
import { VERSAO_TEXTOS, TEXTOS_DECISAO, SEL_LOTE, sha256, estadoDaOportunidade } from './_oportunidade-selecionada.js';

export const RECIBO = {
  aprovada: 'Registramos sua aprovação para a reunião. A equipe vai propor a data. Nenhum lance foi autorizado.',
  recusada: 'Registramos sua recusa. Nenhum lance será dado neste imóvel. A equipe segue buscando outras opções.',
};

export async function registrarDecisao({ linha, decisao, motivo = null, clienteId, clienteEmail, ip = null, userAgent = null, canal = 'app', triagem = null }) {
  // triagem.viavel === false (WhatsApp, 12/12): aprovação registrada SEM reunião e sem chamar o analista.
  const semReuniao = triagem?.viavel === false;
  if (!['aprovada', 'recusada'].includes(decisao)) return { ok: false, http: 400, erro: 'Decisão inválida.' };
  const [loteVivo] = await lerLista(`imoveis_leilao?id=eq.${linha.imovel_id}&select=${SEL_LOTE},ativo&limit=1`);
  const estado = estadoDaOportunidade(linha, loteVivo);
  if (estado === 'expirada') return { ok: false, http: 409, erro: 'As datas deste leilão já passaram, então não há mais o que decidir.' };
  if (estado === 'equipe_confere' && decisao === 'aprovada') return { ok: false, http: 409, erro: 'Este lote saiu da nossa lista e a equipe está conferindo. Avisaremos você.' };

  const texto = TEXTOS_DECISAO[decisao];
  // O filtro por status torna a decisão atômica: dois cliques (ou tela + WhatsApp) gravam uma vez só.
  const r = await sb(`oportunidades_selecionadas?id=eq.${linha.id}&cliente_id=eq.${clienteId}&status=eq.selecionada&select=*`, {
    method: 'PATCH', prefer: 'return=representation', body: {
      status: decisao, decidida_em: new Date().toISOString(), decisao_texto: texto, decisao_texto_versao: VERSAO_TEXTOS, decisao_texto_sha256: sha256(texto),
      decisao_ip: ip, decisao_user_agent: userAgent, decisao_canal: canal, ...(triagem ? { triagem_viabilidade: triagem } : {}),
      motivo_recusa: decisao === 'recusada' ? (String(motivo || '').trim().slice(0, 500) || null) : null,
    } });
  if (!r.ok) throw new Error(`decisão HTTP ${r.status}`);
  const [gravada] = await r.json();
  if (!gravada) return { ok: false, http: 409, erro: 'Esta oportunidade já foi respondida.' };

  const lote = linha.retrato?.lote || {};
  const titulo = lote.titulo || lote.tipo || linha.imovel_id;
  const avisos = [];
  // A decisão já vale. Falha daqui em diante não a desfaz: fica no log, no e-mail à equipe e em oportunidades_paradas().
  try {
    if (decisao === 'aprovada' && !semReuniao) {
      const rs = await sb('solicitacoes', { method: 'POST', prefer: 'return=representation', body: {
        user_id: clienteId, imovel_ref: linha.imovel_id, imovel_nome: String(titulo).slice(0, 300), imovel_cidade: lote.cidade || '',
        tipo: 'consulta', status: 'solicitado', analista_id: linha.selecionada_por,
        notas_analista: `Reunião de apresentação: o cliente aprovou a oportunidade selecionada pela equipe${canal === 'whatsapp' ? ' (pelo WhatsApp)' : ''}. A aprovação não autoriza lance.`,
      } });
      const [sol] = rs.ok ? await rs.json() : [];
      if (sol?.id) {
        const rv = await sb(`oportunidades_selecionadas?id=eq.${linha.id}&select=id`, { method: 'PATCH', prefer: 'return=representation', body: { solicitacao_id: sol.id } });
        if (!rv.ok || !(await rv.json()).length) { console.error('[oportunidade-decisao] solicitação não vinculada', linha.id, rv.status); avisos.push('solicitação criada e não vinculada'); }
      } else {
        console.error('[oportunidade-decisao] reunião não entrou na fila', linha.id, rs.status);
        avisos.push('a reunião não entrou na fila');
      }
    }
    await logAtividade(clienteId, decisao === 'aprovada' ? 'oportunidade_aprovada' : 'oportunidade_recusada',
      `Cliente ${decisao === 'aprovada' ? 'aprovou para reunião' : 'recusou'}${canal === 'whatsapp' ? ' pelo WhatsApp' : ''}: ${String(titulo).slice(0, 140)}`, { oportunidade_id: linha.id, imovel_id: linha.imovel_id, canal }, clienteId);
    const ra = await emailAEquipeOportunidade({ decisao, titulo, clienteEmail: clienteEmail || 'O cliente', motivo: gravada.motivo_recusa, avisos: [...avisos, ...(canal === 'whatsapp' ? ['respondido pelo botão do WhatsApp'] : []), ...(semReuniao ? [`INVIÁVEL pela triagem dos relatórios (${triagem.motivos.join('; ')}): não foi ao analista nem à fila de reunião`] : [])] });
    if (!ra.ok) console.error('[oportunidade-decisao] aviso à equipe não saiu', linha.id, ra.error);
  } catch (e) {
    console.error('[oportunidade-decisao] depois da decisão', linha.id, e.message);
  }
  return { ok: true, status: decisao, recibo: RECIBO[decisao], gravada, titulo };
}
