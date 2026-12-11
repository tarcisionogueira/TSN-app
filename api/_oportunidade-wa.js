/**
 * Indicações da equipe pelo WhatsApp — fase 1 do "BidPro assessor pelo WhatsApp" (12/12, dono).
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * QUEM PUXA É O CLIENTE (dono, 12/12: "ele tem que solicitar"). Selecionar o lote no sistema NÃO dispara WhatsApp;
 * o aviso continua sendo o e-mail. Quando o cliente pergunta na conversa ("quais imóveis vocês separaram?",
 * "minhas indicações"), `mostrarIndicacoesWa` manda cada indicação aguardando resposta como mensagem com os botões
 * Aprovar/Recusar (mensagem interativa da janela de 24 h, sem modelo da Meta). O botão volta como texto citando a
 * mensagem (wa_mensagens.contexto_wamid = oportunidades_selecionadas.aviso_wa_wamid); `tratarBotaoOportunidade`
 * grava a decisão pelo mesmo caminho da tela inicial (api/_oportunidade-decisao.js). Aprovou: reunião na fila, e-mail
 * à equipe e push ao analista que selecionou ("enviar ao jurídico").
 *
 * Só vale para o cliente DONO do telefone (perfil ligado à conversa): ninguém aprova por outra pessoa dizendo
 * quem é. Sem a citação, só decide sozinho se houver UMA indicação mostrada aguardando; com várias, pergunta qual.
 */
import { lerLista, sb } from './_atendimento-canal.js';
import { imovelCurto, brl } from './_wa-parcelas.js';
import { proximaPraca, estadoDaOportunidade, SEL_LOTE } from './_oportunidade-selecionada.js';
import { registrarDecisao } from './_oportunidade-decisao.js';
import { avisarNoCelular } from './_push-equipe.js';
import { graph } from './_wa-modelo-meta.js';
import { relatoriosProntos, avaliarViabilidade } from './_relatorio-wa.js';

const BASE = 'https://www.bidprobrasil.com.br';
export const RE_BOTAO_OPORTUNIDADE = /^\s*(aprovar|aprovo|recusar|recuso)\s*[.!]?\s*$/i;
export const RE_PEDE_INDICACOES = /\bminhas?\s+(?:indica[çc]|oportunidad)|\bindica[çc](?:ão|ao|ões|oes)\s+(?:d[ae]|que|pra|para)|im[óo]ve(?:l|is)\s+(?:que\s+)?(?:voc[êe]s\s+|vcs\s+)?(?:separ|indic|selecion)|separaram|tem\s+(?:algum\s+)?im[óo]vel\s+(?:pra|para)\s+mim/i;
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';

async function enviarComBotoes(tel, texto) {
  const r = await graph(`${String(process.env.WA_PHONE_NUMBER_ID || '').trim()}/messages`, {
    messaging_product: 'whatsapp', to: tel, type: 'interactive',
    interactive: { type: 'button', body: { text: texto.slice(0, 1024) }, action: { buttons: [
      { type: 'reply', reply: { id: 'op_aprovar', title: 'Aprovar' } },
      { type: 'reply', reply: { id: 'op_recusar', title: 'Recusar' } },
    ] } },
  });
  const wamid = r?.messages?.[0]?.id;
  if (!wamid) throw new Error('Meta não devolveu o id da mensagem');
  await sb('wa_mensagens?on_conflict=wamid', { method: 'POST', prefer: 'resolution=ignore-duplicates,return=minimal', body: { wamid, telefone: tel, canal: 'oficial', direcao: 'enviada', autor: 'ia', tipo: 'interactive', texto, ocorrido_em: new Date().toISOString() } })
    .catch((e) => console.warn('[oportunidade-wa] mensagem não registrada:', e?.message || e));
  return wamid;
}

/**
 * O cliente pediu as indicações: manda até 3 aguardando resposta, cada uma com Aprovar/Recusar. true = respondeu.
 */
export async function mostrarIndicacoesWa({ perfil, tel, msgs, enviarTexto }) {
  if (!perfil?.id || !msgs.some((m) => RE_PEDE_INDICACOES.test(String(m.texto || '')))) return false;
  const linhas = await lerLista(`oportunidades_selecionadas?cliente_id=eq.${perfil.id}&status=eq.selecionada&select=*&order=selecionada_em.desc&limit=10`);
  const ids = [...new Set(linhas.map((l) => l.imovel_id))];
  const lotes = ids.length ? await lerLista(`imoveis_leilao?id=in.(${ids.join(',')})&select=${SEL_LOTE},ativo`) : [];
  const vivos = new Map(lotes.map((l) => [l.id, l]));
  const abertas = linhas.filter((l) => estadoDaOportunidade(l, vivos.get(l.imovel_id)) === 'aguardando').slice(0, 3);
  if (!abertas.length) {
    await enviarTexto(`${primeiroNome(perfil.nome) ? `${primeiroNome(perfil.nome)}, n` : 'N'}o momento não há imóvel separado pela equipe esperando a sua resposta. Quer que eu procure no acervo pelo seu perfil? Me diga a cidade e o valor que pretende investir.`);
    return true;
  }
  await enviarTexto(abertas.length === 1 ? 'A equipe separou este imóvel para você:' : `A equipe separou ${abertas.length} imóveis para você. Responda cada um pelos botões:`);
  for (const l of abertas) {
    const lote = vivos.get(l.imovel_id) || l.retrato?.lote || {};
    const { dataLeilao } = proximaPraca(lote);
    const valor = Number(lote.valor_minimo_ref ?? lote.valor_minimo) || null;
    const texto = [
      `🏠 ${imovelCurto(lote)}`,
      ...(valor ? [`Lance inicial: ${brl(valor)}`] : []),
      ...(dataLeilao ? [`Leilão: ${new Date(dataLeilao).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`] : []),
      ...(l.motivo_equipe ? ['', `Por que separamos: ${String(l.motivo_equipe).slice(0, 400)}`] : []),
      '', `Relatórios e fotos: ${BASE}/#/imovel/${l.imovel_id}`,
      '', 'Aprovar: se os relatórios confirmarem que o imóvel fecha a conta, a equipe leva à análise jurídica e à reunião com você. Não é lance e não compra nada.',
    ].join('\n');
    let wamid = null; let motivo = null;
    try { wamid = await enviarComBotoes(tel, texto); } catch (e) { motivo = String(e?.message || e).slice(0, 200); }
    const rv = await sb(`oportunidades_selecionadas?id=eq.${l.id}&select=id`, { method: 'PATCH', prefer: 'return=representation', body: {
      ...(wamid ? { aviso_wa_wamid: wamid } : {}), aviso_wa_status: wamid ? 'mostrada' : 'nao_enviado', aviso_wa_motivo: motivo, aviso_wa_em: new Date().toISOString(),
    } }).catch((e) => ({ ok: false, status: e?.message }));
    if (!rv.ok) console.warn('[oportunidade-wa] envio da indicação não gravado', l.id, rv.status);
    if (!wamid) await enviarTexto(`Não consegui mostrar ${imovelCurto(lote)} com os botões agora. Veja e responda pelo app: ${BASE}/#/`);
  }
  return true;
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
  // RELATÓRIOS ANTES DO ANALISTA (12/12, dono): aprovar só ocupa uma pessoa se os relatórios do cliente existirem e o
  // imóvel fechar a conta. Faltando relatório, gera primeiro (sem cota: a indicação foi da equipe) e a decisão espera.
  let triagem = null;
  if (decisao === 'aprovada') {
    const [loteVivo] = await lerLista(`imoveis_leilao?id=eq.${linha.imovel_id}&select=${SEL_LOTE}&limit=1`);
    const prontos = await relatoriosProntos(perfil.id, linha.imovel_id);
    if (!prontos.mercado || !prontos.documental) {
      const [andamento] = await lerLista(`relatorio_pedidos?para_user_id=eq.${perfil.id}&imovel_id=eq.${linha.imovel_id}&status=in.(pendente,processando)&select=id&limit=1`);
      if (!andamento) {
        const r = await sb('relatorio_pedidos', { method: 'POST', prefer: 'return=representation', body: {
          imovel_id: linha.imovel_id, tipo: !prontos.mercado && !prontos.documental ? 'ambos' : !prontos.mercado ? 'mercado' : 'documental',
          para_user_id: perfil.id, pedido_por: 'whatsapp_aprovacao', wa_telefone: botao.telefone, cota: {},
        } });
        if (!r.ok) throw new Error(`pedido de relatório não gravado (HTTP ${r.status})`);
      }
      await enviarTexto(`Antes de levar ${titulo} para a equipe, preciso dos relatórios de mercado e documental dele, que estou gerando agora (uns 15 minutos). Mando o resultado aqui; se fizer sentido, toque em Aprovar de novo.`);
      return true;
    }
    triagem = avaliarViabilidade({ lote: loteVivo || linha.retrato?.lote || {}, ...prontos });
  }
  const d = await registrarDecisao({ linha, decisao, clienteId: perfil.id, clienteEmail: perfil.nome || 'O cliente',
    ip: null, userAgent: `whatsapp:${String(botao.telefone || '').slice(-4)}`, canal: 'whatsapp', triagem });
  if (!d.ok) { await enviarTexto(`Não consegui registrar sua resposta sobre ${titulo}: ${d.erro}`); return true; }
  if (decisao === 'aprovada' && triagem?.viavel === false) {
    await enviarTexto(`Registrei seu interesse em ${titulo}, mas pelos relatórios ele não fecha a conta: ${triagem.motivos.join(' e ')}. Por isso não vou levar este para a análise jurídica.\n\nQuer que eu procure outros no seu perfil? Me diga a cidade e o valor que pretende investir. Se mesmo assim quiser conversar sobre ele, é só pedir que chamo alguém da equipe.`);
  } else if (decisao === 'aprovada') {
    await enviarTexto(`Registrado! Você aprovou ${titulo}. ${d.recibo}\n\nAgora a equipe leva o imóvel à análise jurídica e marca a reunião com você. Lance só com a sua autorização, por escrito e com o valor máximo.`);
    await avisarNoCelular([linha.selecionada_por].filter(Boolean), {
      title: 'Cliente aprovou pelo WhatsApp', body: `${perfil.nome || 'Cliente'} aprovou ${titulo}${triagem?.desconto != null ? ` (${triagem.desconto}% abaixo do mercado, risco ${triagem.risco || '?'})` : ''}. Próximo passo: enviar ao jurídico.`,
      url: `${BASE}/#/assessorados/${perfil.id}/oportunidades?nome=${encodeURIComponent(perfil.nome || 'cliente')}`, tag: 'oportunidade',
    }).catch((e) => console.warn('[oportunidade-wa] push ao analista não saiu:', e?.message || e));
  } else {
    await enviarTexto(`Registrado: você recusou ${titulo}. ${d.recibo}\n\nSe quiser, conte em uma frase o motivo (preço, local, tipo do imóvel…). Isso ajuda a acertar as próximas indicações.`);
  }
  return true;
}
