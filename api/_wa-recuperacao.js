/**
 * RECUPERAÇÃO DE VENDA E NOVA TRANSMISSÃO DA PALESTRA (15/12, dono: "não quero mandar o link no grupo, mas sim individual,
 * para quem demonstrou interesse e pessoas novas que entraram depois da live pelas campanhas apenas").
 *
 *  - `wa_recuperacao`: mensagem individual em texto livre, escrita por grupo (assistiu / não assistiu / comprador). Só sai com
 *    situacao='liberado', das 9h às 20h (até 23h só se `enviar_apos` for depois das 20h do mesmo dia), dentro da janela de 24 h, e só se a pessoa NÃO escreveu depois de a linha ser criada
 *    (quem voltou a falar já está com a IA ou com a equipe).
 *  - `app_config.wa_replay`: { ativo, marca, novos_desde, ate, quando }. `quando` vazio = dia a confirmar: a IA não inventa.
 *    Quem quer o link ganha `wa_conversas.replay_interesse_em` pelo marcador [[REPLAY]].
 *  - Na hora, quem manda o link é o `_palestra-sala-wa.js`, com `publico: 'replay'` em `wa_sala_palestra`.
 */
import { enviarTextoOficial } from './_whatsapp-envio.js';
import { motivoParaSegurar } from './_wa-mal-entendido.js';
import { avisarDono } from './_alertas.js';

const MIN = 60e3;
const JANELA_MS = 24 * 3600e3;

/** A configuração, se a nova transmissão ainda está por acontecer; senão null. Puro. */
export function replayVigente(cfg, agoraMs = Date.now()) {
  if (!cfg?.ativo || !cfg.marca) return null;
  if (!(agoraMs < Date.parse(cfg.ate))) return null;
  // 16/12 (dono: "hoje de novo às 20h e amanhã de novo"): `sessoes` = inícios em ISO. O "quando" sai das que ainda não
  // acabaram, com "hoje"/"amanhã" calculados na hora — texto fixo envelhecia ("hoje" dito no dia seguinte).
  if (Array.isArray(cfg.sessoes) && cfg.sessoes.length) {
    const prox = cfg.sessoes.map(Date.parse).filter((t) => Number.isFinite(t) && agoraMs < t + 60 * MIN).sort((a, b) => a - b);
    if (!prox.length) return null;
    // 16/12, dono: "é o mesmo conteúdo gravado: diga que será hoje; só para quem não puder, que amanhã tem de novo".
    // `agoraNaSessao`: a sessão já começou e ainda não acabou (16/12, Marcos: respondeu "Ok" ao lembrete das 19h50 e a
    // IA, sem saber que a transmissão estava no ar, perguntou se ele "aproveitou a transmissão de ontem").
    return { ...cfg, quando: diaHora(prox[0], agoraMs), reserva: prox[1] ? diaHora(prox[1], agoraMs) : null, agoraNaSessao: prox[0] <= agoraMs };
  }
  return cfg;
}
const fmt = (o) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', ...o });
function diaHora(t, agoraMs) {
  const dia = (ms) => fmt({ year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  const rel = dia(t) === dia(agoraMs) ? 'hoje' : dia(t) === dia(agoraMs + 24 * 3600e3) ? 'amanhã' : fmt({ weekday: 'long' }).format(new Date(t));
  const h = fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(t)).replace(':00', 'h').replace(':', 'h');
  return `${rel} (${fmt({ day: '2-digit', month: '2-digit' }).format(new Date(t))}), às ${h}`;
}
/**
 * ENCONTRO DA ASSESSORIA (16/12, dono): "para quem tem perfil para assessoria, no sábado às 10h farei um meeting para tirar
 * dúvidas, mostrar cases e abrir um pouco da operação. O foco é a venda do curso." Config em app_config
 * `wa_encontro_assessoria`: { quando, ate, agenda? } — `agenda` = link da agenda de avaliação individual. Puro.
 */
export function textoEncontroAssessoria(cfg, perfil = null, agoraMs = Date.now()) {
  if (!cfg) return '';
  if (perfil && ['assessorado', 'assessorado_anual'].includes(perfil.role)) return '';
  const encontro = !!cfg.quando && agoraMs < Date.parse(cfg.ate);
  // A agenda individual vive mais que o encontro de sábado (vai até 24/12): prazo próprio em `agenda_ate`.
  const agenda = !!cfg.agenda && agoraMs < Date.parse(cfg.agenda_ate || cfg.ate);
  if (!encontro && !agenda) return '';
  let t = '\n\n## ASSESSORIA — ENCONTRO E AVALIAÇÃO INDIVIDUAL: O FOCO DA CONVERSA CONTINUA SENDO O CURSO. Nada disto é para todo mundo. ';
  if (encontro) {
    t += `ENCONTRO: ${cfg.quando} o Tarcísio faz um encontro online para tirar dúvidas sobre a Assessoria, mostrar casos e abrir um pouco da operação. `
      + 'Mencione SÓ quando a pessoa mostrar perfil ou interesse de Assessoria (quer que alguém procure e acompanhe a compra, procura algo difícil, tem capital e pouco tempo) ou perguntar dela. '
      + 'Conte do encontro em uma frase e pergunte se ela quer participar. Disse que sim: confirme que a equipe manda o link por aqui e inclua [[OFERTA: assessoria]] e [[ESCALAR]]. ';
  }
  if (agenda) {
    // 16/12, dono: "para os que estão aquecidos e na intenção de assessoria, para não desperdiçar o tempo dos atendentes".
    t += `AVALIAÇÃO INDIVIDUAL (1 hora com a equipe, horário escolhido pela própria pessoa): o link de agendamento é ${cfg.agenda} . `
      + 'Mande esse link SÓ para quem já contou as quatro coisas (dono, 27/12, sem exceção): cidade ou região, objetivo, que quer que a nossa equipe faça por ela e que tem R$ 100 mil ou mais disponíveis hoje (bem que ainda vai vender não conta). '
      + 'Faltou uma: pergunte só ela, sem citar o link. Não tem o perfil: o caminho é o curso ou o Investidor Pro. '
      + 'Ao mandar, diga em uma frase que é uma conversa individual sobre o caso dela e que ela escolhe o horário no link; não escale para a equipe por isso. Não invente horários. ';
  } else {
    t += 'Se a pessoa, com o perfil completo da Assessoria, preferir tratar do caso dela em particular, siga o bloco REUNIÃO COM O ESPECIALISTA. Não invente horários. ';
  }
  return t + 'Não prometa resultado nem preço fora do CATÁLOGO.';
}
export async function lerEncontroAssessoria(sb) {
  const v = (await sb('GET', 'app_config?key=eq.wa_encontro_assessoria&select=value'))?.[0]?.value;
  return v ? (typeof v === 'string' ? JSON.parse(v) : v) : null;
}
export async function lerReplay(sb) {
  const v = (await sb('GET', 'app_config?key=eq.wa_replay&select=value'))?.[0]?.value;
  return replayVigente(typeof v === 'string' ? JSON.parse(v) : v);
}

/** 16/12, dono: "não dizer ao vivo, mas também não dizer gravação". Sem mentir a quem pergunta de frente. */
export const REGRA_FORMATO = ' FORMATO: chame de "palestra" ou "transmissão". Não diga que é ao vivo e não traga por conta própria que é gravada. Se a pessoa perguntar diretamente se é ao vivo ou gravada, NUNCA afirme que é ao vivo: diga em meia frase que o conteúdo foi preparado antes e que as dúvidas são respondidas por aqui.';

export function textoReplayParaIa(cfg, conv = {}) {
  if (!cfg) return '';
  // 16/12, dono: "é a mesma live gravada, quem participou não deve ser convidado novamente".
  // Quem assistiu e DEPOIS pediu para rever (16/12, Marcos: "Já entrei" em 15/12, "Tem replay da aula?" em 16/12) é tratado
  // como quem pediu o link: a regra "já participou, não convide" não pode passar por cima do pedido dela.
  const pediuRever = !!conv?.replay_interesse_em
    && (!conv.palestra_assistiu_em || Date.parse(conv.replay_interesse_em) > Date.parse(conv.palestra_assistiu_em));
  const noAr = cfg.agoraNaSessao
    ? `A TRANSMISSÃO ESTÁ ACONTECENDO AGORA (começou ${cfg.quando}) e quem pediu já recebeu o link individual por aqui. Se a pessoa responder ao lembrete ("ok", "entrei", "obrigado"), responda curto: bom proveito, e que você fica por aqui para as dúvidas. NÃO pergunte se ela assistiu a palestra anterior, não fale em "ontem" e não mude de assunto. `
    : '';
  if (conv?.palestra_assistiu_em && !pediuRever) return '\n\n## NOVA TRANSMISSÃO DA PALESTRA: esta pessoa JÁ PARTICIPOU da palestra, e a nova transmissão é o mesmo conteúdo. NÃO a convide, NÃO ofereça link e NÃO inclua [[REPLAY]]. Responda às dúvidas dela e leve à condição especial vigente. Só se ela mesma pedir para rever, diga que o link chega por aqui e inclua [[REPLAY]].';
  const dia = (cfg.quando ? `Será ${cfg.quando}.` : 'O dia e a hora ainda serão confirmados: diga "ainda esta semana" e NÃO invente data nem horário.')
    + (cfg.reserva ? ` Fale SÓ dessa data. Não anuncie duas sessões: é o mesmo conteúdo. Só se a pessoa disser que não pode nesse horário, conte que haverá de novo ${cfg.reserva}.` : '');
  return `\n\n## NOVA TRANSMISSÃO DA PALESTRA (vale acima do que os outros blocos dizem sobre a palestra já ter passado): ${noAr}quem não assistiu terá outra chance esta semana, gratuita e online. ${dia} `
    + 'Começa do início para cada pessoa que entra e dura cerca de 1 hora. O link chega INDIVIDUALMENTE por este WhatsApp, na hora; não fale em grupo. '
    + (conv?.replay_interesse_em
      ? 'Esta pessoa JÁ pediu o link: não pergunte de novo; se ela perguntar, confirme que o link chega por aqui.'
      : 'Se ela perdeu a palestra, não pôde participar, acabou de chegar pelo anúncio ou pede o link: conte isso em uma frase e pergunte se quer receber. Quando ela disser que sim, ou se já pediu o link ou a vaga, inclua a linha [[REPLAY]] e confirme que o link chega por aqui.')
    + REGRA_FORMATO
    + ' Quem já assistiu não precisa deste convite: responda às dúvidas e leve à condição especial vigente. Quem recusou não é convidado de novo.';
}

/** A nossa última mensagem foi o convite com "responder SIM" e a pessoa disse que sim? Puro. `nossas` vem da mais nova para a mais antiga. */
export function disseSimAoConvite(nossas, falas) {
  // 16/12: os convites dizem "responder SIM", "eu te mando o link por aqui" ou "me avisa que eu mando o link". A Márcia
  // respondeu "Ok" ao segundo e a IA prometeu avisar sem gravar o pedido: ela ficaria sem o link.
  return CONVITE.test(nossas?.[0]?.texto || '')
    && (falas || []).some((f) => /^\W*(sim|s|ok|okay|okk|quero|claro|pode|pode mandar|manda|beleza|blz|com certeza|tenho( sim| interesse)?|garant[ae]|eu quero|👍)(?![a-zà-ú])/i.test(f) && !/\bn[ãa]o\b/i.test(f));
}
const CONVITE = /responder SIM|mando o link por aqui/i;

/** O convite perguntou "você conseguiu assistir/ver?" e a resposta foi só um "não" (16/12, Geovane). Não é recusa do
 *  convite: é "não vi". A IA respondeu com a oferta e esqueceu o link; quem chama garante a pergunta do link. Puro. */
export function naoViuNoConvite(nossas, falas) {
  return CONVITE.test(nossas?.[0]?.texto || '') && /conseguiu (assistir|ver)/i.test(nossas[0].texto)
    && (falas || []).some((f) => /^\W*n[ãa]o(,? (consegui|deu|vi|assisti|pude))?\W*$/i.test(f));
}
/** A última mensagem nossa é o convite da recuperação, mandado pela IA? Então a pessoa responde à IA, mesmo com o chamado
 *  "em atendimento" desde a véspera (16/12, Roseane: "Sim" às 7h38 ficou "aguardando humano" e o pedido não foi gravado). Puro. */
export function respondeAoConviteDaIa(nossas) {
  return nossas?.[0]?.autor === 'ia' && CONVITE.test(nossas[0].texto || '');
}
export const PERGUNTA_LINK = 'Quer que eu te mande o link da nova transmissão por aqui, pouco antes de começar? É só responder SIM.';

/** Filtro de quem recebe o link na hora: quem pediu, ou quem chegou por anúncio depois da palestra. */
export function filtroReplay(s) {
  return s?.publico === 'replay' ? `&or=(replay_interesse_em.not.is.null,and(criado_em.gte.${encodeURIComponent(new Date(s.novos_desde).toISOString())},origem.not.is.null))` : '';
}

/** Pode sair agora? null = sim; senão o motivo. 'espera' não encerra a linha. Puro. */
export function porQueNao(linha, conv, agoraMs = Date.now()) {
  const horaBr = (ms) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms)));
  const h = horaBr(agoraMs);
  // Antes das 9h só quando a própria linha foi marcada para mais cedo (16/12: janelas que fecham às 7h24 e 8h37).
  const desde = linha.enviar_apos ? Math.min(9, horaBr(Date.parse(linha.enviar_apos))) : 9;
  if (!conv) return 'conversa não encontrada';
  if (conv.palestra_assistiu_em) return 'já participou da palestra';
  if (conv.optout_em) return 'pediu para sair';
  const ult = Date.parse(conv.ultima_msg_deles_em);
  if (!(agoraMs < ult + JANELA_MS - 2 * MIN)) return 'janela de 24 h fechada';
  if (ult > Date.parse(linha.criado_em)) return 'voltou a falar antes do envio';
  // Depois das 20h, só a linha que o dono marcou para essa noite (28/12, Carmen: a janela fechava às 22h57), no mesmo dia e até as 23h.
  const diaBr = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(ms));
  const marcada = linha.enviar_apos ? Date.parse(linha.enviar_apos) : NaN;
  const ate = horaBr(marcada || 0) >= 20 && marcada && marcada <= agoraMs && diaBr(marcada) === diaBr(agoraMs) ? 23 : 20;
  if (h < desde && ate === 20 || h >= ate) return 'espera';
  return null;
}

export async function enviarRecuperacoes({ sb, enviar = enviarTextoOficial, agoraMs = Date.now(), limite = 8, avisar = avisarDono }) {
  const agora = new Date(agoraMs).toISOString();
  const fila = await sb('GET', `wa_recuperacao?situacao=eq.liberado&or=(enviar_apos.is.null,enviar_apos.lte.${encodeURIComponent(agora)})&select=*&order=id.asc&limit=${limite}`) || [];
  const out = { enviadas: 0, puladas: 0, falhas: 0 };
  const gravar = (id, campos, filtro = '') => sb('PATCH', `wa_recuperacao?id=eq.${id}${filtro}&select=id`, campos, 'return=representation');
  for (const l of fila) {
    const [conv] = await sb('GET', `wa_conversas?telefone=eq.${encodeURIComponent(l.telefone)}&select=telefone,canal,optout_em,ultima_msg_deles_em,palestra_assistiu_em`) || [];
    const motivo = porQueNao(l, conv?.canal === 'oficial' ? conv : null, agoraMs);
    if (motivo === 'espera') return out;
    if (motivo) { await gravar(l.id, { situacao: 'pulado', motivo }); out.puladas++; continue; }
    // Mesma conferência das respostas do Fred (29/12, Carmen: saiu daqui a promessa de reunião presencial). Volta a rascunho e avisa o dono.
    const dela = await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(l.telefone)}&direcao=eq.recebida&select=texto&order=criado_em.desc&limit=60`)
      .catch((e) => { console.warn('[wa-recuperacao] conversa não lida; a linha espera a próxima rodada:', l.id, e?.message || e); return null; });
    if (!Array.isArray(dela)) continue;
    const segurar = motivoParaSegurar(l.texto, dela.map((x) => x.texto));
    if (segurar) {
      if ((await gravar(l.id, { situacao: 'rascunho', motivo: `segurada: ${segurar}` }, '&situacao=eq.liberado'))?.length) {
        out.seguradas = (out.seguradas || 0) + 1;
        await avisar({ title: '✋ Mensagem da fila não saiu', body: `O texto ${segurar}. Corrija e libere de novo.`, tag: `wa-recuperacao-${l.id}` })
          .catch((e) => console.error('[wa-recuperacao] segurada sem aviso ao dono:', l.id, e?.message || e));
      }
      continue;
    }
    // Reivindica antes de enviar. Linha presa em 'enviando' NÃO volta sozinha: mandar duas vezes é pior que não mandar.
    if (!(await gravar(l.id, { situacao: 'enviando' }, '&situacao=eq.liberado'))?.length) continue;
    let wamid;
    try { wamid = await enviar(l.telefone, l.texto); } catch (e) {
      out.falhas++;
      console.error('[wa-recuperacao] não enviada:', l.id, e?.message || e);
      await gravar(l.id, { situacao: 'erro', motivo: String(e?.message || e).slice(0, 200) });
      continue;
    }
    out.enviadas++;
    await gravar(l.id, { situacao: 'enviado', wamid: wamid || null, enviado_em: new Date().toISOString() });
    if (wamid) await sb('POST', 'wa_mensagens?on_conflict=wamid', { wamid, telefone: l.telefone, canal: 'oficial', direcao: 'enviada', autor: 'ia', tipo: 'recuperacao', texto: l.texto, ocorrido_em: new Date().toISOString() }, 'resolution=ignore-duplicates,return=minimal')
      .catch((e) => console.error('[wa-recuperacao] enviada e não espelhada:', wamid, e?.message || e));
  }
  return out;
}
