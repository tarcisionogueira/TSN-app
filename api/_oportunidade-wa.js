/**
 * Indicação de imóvel pelo WhatsApp — fase 1 do "BidPro assessor pelo WhatsApp" (12/12, dono).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * A equipe seleciona o lote (api/oportunidades-cliente.js) → além do e-mail, o cliente recebe o modelo
 * `oportunidade_indicada` com os botões Aprovar/Recusar. O botão volta como TEXTO citando a mensagem
 * (wa_mensagens.contexto_wamid); o responder chama `tratarBotaoOportunidade` ANTES da IA e a decisão é gravada
 * pelo mesmo caminho da tela inicial (api/_oportunidade-decisao.js). Aprovou: a reunião entra na fila, a equipe
 * recebe e-mail e o analista que selecionou recebe push para seguir ao jurídico.
 *
 * Só vale para o cliente DONO do telefone (perfil ligado à conversa): ninguém aprova por outra pessoa dizendo
 * quem é. Sem a citação, só decide sozinho se houver UMA indicação aguardando; com várias, pergunta qual.
 */
import { lerLista, sb } from './_atendimento-canal.js';
import { enviarModeloParcela, imovelCurto, brl } from './_wa-parcelas.js';
import { proximaPraca } from './_oportunidade-selecionada.js';
import { registrarDecisao } from './_oportunidade-decisao.js';
import { avisarNoCelular } from './_push-equipe.js';

export const MODELO_INDICACAO = 'oportunidade_indicada';
const BASE = 'https://www.bidprobrasil.com.br';
export const RE_BOTAO_OPORTUNIDADE = /^\s*(aprovar|aprovo|recusar|recuso)\s*[.!]?\s*$/i;
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || 'tudo bem';

/** Manda a indicação e grava o desfecho na linha. Nunca lança (o e-mail já foi; isto é canal a mais). */
export async function avisarOportunidadeWa({ linha, lote, clienteId }) {
  let r;
  try {
    const [perfil] = await lerLista(`perfis?id=eq.${clienteId}&select=id,nome,telefone&limit=1`);
    if (!perfil) r = { enviado: false, motivo: 'cliente sem perfil' };
    else {
      const { dataLeilao } = proximaPraca(lote);
      const valor = Number(lote.valor_minimo_ref ?? lote.valor_minimo) || null;
      r = await enviarModeloParcela({ perfil, nome: MODELO_INDICACAO, vars: [
        primeiroNome(perfil.nome), imovelCurto(lote), valor ? brl(valor) : 'a confirmar', dataLeilao ? new Date(dataLeilao).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : 'data a confirmar', `${BASE}/#/`,
      ] });
    }
  } catch (e) { r = { enviado: false, motivo: String(e?.message || e).slice(0, 200) }; }
  const rv = await sb(`oportunidades_selecionadas?id=eq.${linha.id}&select=id`, { method: 'PATCH', prefer: 'return=representation', body: {
    aviso_wa_wamid: r.wamid || null, aviso_wa_status: r.enviado ? 'enviado' : 'nao_enviado', aviso_wa_motivo: r.enviado ? null : r.motivo, aviso_wa_em: new Date().toISOString(),
  } }).catch((e) => ({ ok: false, status: e?.message }));
  if (!rv.ok) console.warn('[oportunidade-wa] desfecho do WhatsApp não gravado', linha.id, rv.status);
  return r;
}

/**
 * Trata "Aprovar"/"Recusar" na conversa. Devolve true quando respondeu (a IA não fala por cima), false para seguir.
 * `msgs` = as mensagens pendentes desta pessoa (com texto e contexto_wamid).
 */
export async function tratarBotaoOportunidade({ perfil, msgs, enviarTexto }) {
  const botao = [...msgs].reverse().find((m) => RE_BOTAO_OPORTUNIDADE.test(String(m.texto || '')));
  if (!botao || !perfil?.id) return false;
  const decisao = /^\s*aprov/i.test(botao.texto) ? 'aprovada' : 'recusada';
  let linha = null;
  if (botao.contexto_wamid) {
    [linha] = await lerLista(`oportunidades_selecionadas?aviso_wa_wamid=eq.${encodeURIComponent(botao.contexto_wamid)}&cliente_id=eq.${perfil.id}&select=*&limit=1`);
    if (!linha) return false; // citou outra mensagem (ex.: parcela): não é conosco
  } else {
    const abertas = await lerLista(`oportunidades_selecionadas?cliente_id=eq.${perfil.id}&status=eq.selecionada&aviso_wa_wamid=not.is.null&select=*&order=selecionada_em.desc&limit=5`);
    if (!abertas.length) return false;
    if (abertas.length > 1) {
      await enviarTexto(`Você tem ${abertas.length} imóveis indicados esperando resposta. Para eu registrar no certo, toque no botão "${decisao === 'aprovada' ? 'Aprovar' : 'Recusar'}" da mensagem do imóvel, ou responda pelo app em ${BASE}/#/`);
      return true;
    }
    linha = abertas[0];
  }
  const titulo = imovelCurto(linha.retrato?.lote || {});
  if (linha.status !== 'selecionada') {
    await enviarTexto(`A indicação de ${titulo} já estava respondida (${linha.status === 'aprovada' ? 'aprovada' : linha.status === 'recusada' ? 'recusada' : 'encerrada'}). Se mudou de ideia, me conte aqui que a equipe ajusta.`);
    return true;
  }
  const d = await registrarDecisao({ linha, decisao, clienteId: perfil.id, clienteEmail: perfil.nome || 'O cliente',
    ip: null, userAgent: `whatsapp:${String(botao.telefone || '').slice(-4)}`, canal: 'whatsapp' });
  if (!d.ok) { await enviarTexto(`Não consegui registrar sua resposta sobre ${titulo}: ${d.erro}`); return true; }
  if (decisao === 'aprovada') {
    await enviarTexto(`Registrado! Você aprovou ${titulo}. ${d.recibo}\n\nAgora a equipe leva o imóvel à análise jurídica e marca a reunião com você. Lance só com a sua autorização, por escrito e com o valor máximo.`);
    await avisarNoCelular([linha.selecionada_por].filter(Boolean), {
      title: 'Cliente aprovou pelo WhatsApp', body: `${perfil.nome || 'Cliente'} aprovou ${titulo}. Próximo passo: enviar ao jurídico.`,
      url: `${BASE}/#/assessorados/${perfil.id}/oportunidades?nome=${encodeURIComponent(perfil.nome || 'cliente')}`, tag: 'oportunidade',
    }).catch((e) => console.warn('[oportunidade-wa] push ao analista não saiu:', e?.message || e));
  } else {
    await enviarTexto(`Registrado: você recusou ${titulo}. ${d.recibo}\n\nSe quiser, conte em uma frase o motivo (preço, local, tipo do imóvel…). Isso ajuda a acertar as próximas indicações.`);
  }
  return true;
}
