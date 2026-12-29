/**
 * CADÊNCIA DO E-MAIL DE OPORTUNIDADES POR SEGMENTO (pedido do dono, 24/09).
 *
 * O dono pediu custo × efetividade priorizando quem paga. Medido nos 60 dias anteriores: o
 * gratuito NOVO clica 10%, o ATIVO no site 8,5%, o INATIVO 0,5% (1 clique em 204 e-mails).
 * Mandar semanal a quem não abre gasta reputação do domínio — e quem paga a conta é o e-mail
 * do PAGANTE, que passa a cair no spam junto.
 *
 * Os números vêm de `app_config.cadencia_email` (JSON, editável sem deploy). `PADRAO` é só o
 * que vale se a leitura falhar — e o cron registra que caiu no padrão.
 */
export const PADRAO = {
  pagante: 7, assessorado: 14, novo: 7, ativo: 14, inativo: 28, pausado: 60,
  novo_dias_conta: 14, ativo_janela_dias: 30, pausa_apos_sem_abrir: 4,
  itens_padrao: 10, itens_gratuito_ativo: 6, itens_veiculos: 5,   // 23/10: 10 imóveis + 5 veículos
  imediato_max_semana: 2, imediato_piso_pontos: 80, imediato_janela_horas: 36,
  // TETO DE 100/DIA DO RESEND (24/09): o cron de alertas deixa `reserva_transacional` e-mails
  // do dia para relatório pronto/cadastro/suporte, e o gratuito ainda deixa `reserva_pagante`
  // para quem paga. O que não coube hoje sai no próximo dia útil (ver `podeRecorrenteHoje`).
  reserva_transacional: 15, reserva_pagante: 10,
  // Dose diária do gratuito (29/12): quem esperava entra aos poucos, sem despejar o atraso num dia só.
  dose_gratuito_dia: 120,
};

// Pagante e assessorado passam na frente quando o orçamento do dia está acabando.
const PRIORITARIOS = new Set(['pagante', 'assessorado']);

export const ROLES_PAGANTE = new Set(['top2', 'top2_anual', 'clube', 'admin']);

const DIA = 24 * 3600 * 1000;

/**
 * @param {{role, created_at}} perfil
 * @param {object|undefined} sinais  linha de alertas_sinais_oportunidades (janela = pausa_apos_sem_abrir)
 * @param {object} cfg  PADRAO mesclado com app_config.cadencia_email
 * @param {number} agora  Date.now()
 * @returns {{segmento, dias, itens, rotuloFrequencia}}
 */
export function segmentoCadencia(perfil, sinais, cfg = PADRAO, agora = Date.now()) {
  const c = { ...PADRAO, ...(cfg || {}) };
  const t = (d) => (d ? new Date(d).getTime() : 0);
  const itens = c.itens_padrao;
  if (ROLES_PAGANTE.has(perfil.role)) return { segmento: 'pagante', dias: c.pagante, itens, rotuloFrequencia: 'toda semana' };
  if (perfil.role === 'assessorado') return { segmento: 'assessorado', dias: c.assessorado, itens, rotuloFrequencia: 'a cada 15 dias' };
  if (agora - t(perfil.created_at) < c.novo_dias_conta * DIA) return { segmento: 'novo', dias: c.novo, itens, rotuloFrequencia: 'toda semana' };
  const janela = agora - c.ativo_janela_dias * DIA;
  // Abrir o e-mail também conta (29/12): 97 gratuitos abriam o último e recebiam só uma vez por mês.
  if (t(sinais?.ultima_atividade) > janela || t(sinais?.ultimo_clique) > janela || t(sinais?.ultima_abertura) > janela || sinais?.ultimo_aberto) {
    return { segmento: 'ativo', dias: c.ativo, itens: c.itens_gratuito_ativo, rotuloFrequencia: 'a cada 15 dias' };
  }
  // Pausa: N envios seguidos sem NENHUMA abertura (4 desde 29/12; eram 7). Exige a
  // amostra cheia — quem ainda não recebeu N nunca é pausado por falta de chance de abrir.
  const pausar = (sinais?.enviados_ult || 0) >= c.pausa_apos_sem_abrir && (sinais?.abertos_ult || 0) === 0;
  // Antes de pausar, um e-mail pergunta se a pessoa quer continuar (no máximo um a cada 180 dias).
  if (pausar && agora - t(sinais?.perguntou_continuar_em) > 180 * DIA) return { segmento: 'ultimo_aviso', dias: c.inativo, itens, rotuloFrequencia: 'uma vez por mês' };
  if (pausar) return { segmento: 'pausado', dias: c.pausado, itens, rotuloFrequencia: 'de vez em quando' };
  return { segmento: 'inativo', dias: c.inativo, itens, rotuloFrequencia: 'uma vez por mês' };
}

/** O último envio foi recente demais para o segmento? (folga de 12 h: o cron roda 1x/dia). */
export function cedoDemais(ultimoEnvio, dias, agora = Date.now()) {
  if (!ultimoEnvio) return false;
  return new Date(ultimoEnvio).getTime() > agora - (dias * 24 - 12) * 3600 * 1000;
}

/**
 * O recorrente pode sair HOJE? Segunda é o dia principal, mas até 21/09 era o ÚNICO: com o teto
 * de 100/dia do Resend a segunda saturou (80 de 80 do orçamento, 68 deles alertas) e quem ficou
 * de fora esperava a PRÓXIMA segunda — o comentário do cron dizia "entra amanhã", e não entrava.
 * Agora quem está em dia com a cadência e não recebeu sai no próximo dia útil (ter–sex), e o
 * `cedoDemais` impede o segundo envio a quem já recebeu na segunda.
 */
export function podeRecorrenteHoje(agora = Date.now()) {
  const d = new Date(agora).getUTCDay();
  return d >= 1 && d <= 5;
}

/**
 * Ainda cabe no orçamento do dia para este segmento? `restante` = o que sobra dos 80 do
 * `enviarEmail` (100 do Resend − 20 do cadastro). Nunca é o gate duro — esse é a reserva
 * atômica no banco —, é a ORDEM de quem fica para amanhã.
 */
export function cabeNoOrcamento(segmento, restante, cfg = PADRAO) {
  const c = { ...PADRAO, ...(cfg || {}) };
  const piso = c.reserva_transacional + (PRIORITARIOS.has(segmento) ? 0 : c.reserva_pagante);
  return restante > piso;
}

/** Pagante, assessorado e admin: passam na frente e não entram na dose diária. */
export function ehPrioritario(perfil) {
  return ROLES_PAGANTE.has(perfil?.role) || perfil?.role === 'assessorado';
}

/**
 * Esta pessoa recebe HOJE? 'recorrente' | 'imediato' | null. É a ÚNICA régua: monta a fila e confere
 * de novo na hora do envio.
 */
export function modoDeEnvio(perfil, alerta, sinais, cfg = PADRAO, { agora = Date.now(), forcar = false } = {}) {
  const c = { ...PADRAO, ...(cfg || {}) };
  if (alerta && alerta.ativo === false) return null; // descadastrado
  if (!alerta?.ultimo_envio) {
    // 1º e-mail: 24 h depois da criação da conta, em qualquer dia da semana.
    const idade = perfil.created_at ? agora - new Date(perfil.created_at).getTime() : 0;
    return idade >= DIA ? 'recorrente' : null;
  }
  const seg = segmentoCadencia(perfil, sinais, c, agora);
  if ((podeRecorrenteHoje(agora) || forcar) && !cedoDemais(alerta.ultimo_envio, seg.dias, agora)) return 'recorrente';
  if (seg.segmento === 'pagante' && !forcar && (sinais?.imediatos_7d || 0) < c.imediato_max_semana) return 'imediato';
  return null;
}

/** Sorteio estável do teste: a mesma pessoa fica sempre no mesmo grupo. */
export function grupoTeste(userId) {
  let h = 0x811c9dc5;
  for (const ch of String(userId)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0; h ^= h >>> 12;
  return { assunto: h & 1 ? 'imovel' : 'padrao', horario: h & 2 ? 'tarde' : 'cedo' };
}

/**
 * FILA DO DIA (29/12). Até aqui o cron andava por id e a corrente de chamadas parava sempre depois de 5
 * lotes: 349 de 946 cadastros nunca eram alcançados, pagantes entre eles. Agora a ordem é quem paga
 * primeiro e, dentro de cada grupo, quem espera há mais tempo (nunca recebeu = espera desde o cadastro).
 * `janela` ('cedo' | 'tarde') = teste de horário: o gratuito só entra na fila do horário sorteado para ele; quem paga
 * entra em qualquer uma (na prática, às 8h).
 * `avaliados` = quem já foi tratado hoje (sem lote para mandar, endereço morto): não trava a frente da fila.
 */
export function montarFila(perfis, alertaMap, sinaisMap, cfg, { avaliados = new Set(), agora = Date.now(), forcar = false, janela = null } = {}) {
  const espera = (p) => new Date(alertaMap[p.id]?.ultimo_envio || p.created_at || 0).getTime();
  return perfis
    .filter((p) => !avaliados.has(p.id) && (!janela || ehPrioritario(p) || grupoTeste(p.id).horario === janela) && modoDeEnvio(p, alertaMap[p.id], sinaisMap[p.id], cfg, { agora, forcar }))
    .map((p) => ({ id: p.id, prioritario: ehPrioritario(p), desde: espera(p) }))
    .sort((a, b) => (b.prioritario - a.prioritario) || (a.desde - b.desde));
}

/** Veredito do health-check sobre a última rodada (`alerta_estado.enviar_alertas_cron`). */
export function vereditoFila(d) {
  if (d?.falha) return { status: 'erro', detalhe: `A última rodada não enviou: ${d.falha}.` };
  if (d?.prioritarios_restantes === undefined) return { status: 'aviso', detalhe: 'Rastro sem os números da fila: não dá para confirmar que todos foram alcançados.' };
  const base = `${d.enviados_hoje} enviado(s) no dia · faltaram ${d.prioritarios_restantes} pagante(s)/assessorado(s) e ${d.gratuitos_restantes} gratuito(s).`;
  if (d.prioritarios_restantes > 0) return { status: 'erro', detalhe: `${base} Pagante ficou sem ser tratado: a fila parou antes do fim.` };
  if (d.gratuitos_restantes > 0 && !d.dose_atingida) return { status: 'erro', detalhe: `${base} A fila parou antes do fim SEM ter atingido a dose diária (${d.dose}).` };
  // Dose atingida é o ritmo combinado; vira aviso quando a espera cresce além de uma semana de doses.
  if (d.gratuitos_restantes > d.dose * 5) return { status: 'aviso', detalhe: `${base} A fila cresce mais rápido que a dose diária (${d.dose}): aumentar em app_config.cadencia_email.` };
  return { status: 'ok', detalhe: base + (d.gratuitos_restantes ? ` Dose diária atingida (${d.dose}); o resto sai nos próximos dias.` : '') };
}
