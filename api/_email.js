/**
 * Helper de envio de e-mail via Resend (Edge-compatível).
 * Suporta anexos: { filename, path } (URL que o Resend busca) ou { filename, content } (base64).
 * Retorna { ok, id, error }.
 */
import { registrarUso } from './_uso.js';
import { fetchExternoSeguro } from './_allowed-hosts.js';
import { atualizarRascunho, enviarRascunho, responderNoFio } from './_resend-inbox.js';

const RESEND_KEY = process.env.RESEND_API_KEY;

// CAIXA DE COMUNICAÇÃO (11/12, dono): campanha e comunicação em massa saem de um endereço próprio, não da caixa pessoal
// do Tarcísio. Saindo de tarcisio@, o espelho do resend-webhook copiava cada envio para os Enviados dele (652 da PPA7D em
// 2 dias) e embaralhava o fluxo pessoal. comunicacao@ não está em `equipe_email`: o envio não é espelhado como pessoal.
// Não recebe resposta (dono, 11/12): sai sem reply_to e o e-mail leva o botão do WhatsApp; se alguém responder mesmo
// assim, a mensagem cai na caixa da equipe (rede de segurança, não canal). O nome continua o do Tarcísio: tom de carta.
export const EMAIL_COMUNICACAO = 'comunicacao@bidprobrasil.com.br';
export const REMETENTE_COMUNICACAO = `Tarcísio Nogueira | BidPro Brasil <${EMAIL_COMUNICACAO}>`;
const SB_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;

// ─── ORÇAMENTO DIÁRIO (13/09) ────────────────────────────────────────────────────────────
// Plano Free do Resend: 100 e-mails/dia, sem contrato de plano pago por decisão do dono (usar
// o máximo do teto grátis agora, decidir upgrade quando o volume pedir). O `/signup` do
// Supabase Auth manda e-mail de confirmação SÍNCRONO pela MESMA conta Resend, e um cadastro
// não pode esperar até amanhã — mas aquele envio não passa por este arquivo (é o GoTrue
// falando SMTP direto) e por isso NUNCA aparece em `emails_log`. RESERVA_AUTH é uma margem às
// cegas para não deixar nosso próprio volume (relatório pronto, alertas, etc.) engolir a cota
// que o cadastro de cliente novo precisa no mesmo instante.
// 11/12: ajustável por RESEND_TETO_DIARIO (plano pago do Resend não tem teto diário; 100 = plano grátis).
// Valor inválido ou ausente = 100: errar para menos segura o envio, errar para mais estoura a franquia.
const TETO_DIARIO_RESEND = (() => { const n = Number(process.env.RESEND_TETO_DIARIO); return Number.isFinite(n) && n >= 100 ? Math.floor(n) : 100; })();
const RESERVA_AUTH = 20;
// ─── RESERVA DOS CONTATOS QUE NÃO PODEM ESPERAR (29/12, dono) ─────────────────────────────
// Jurídico, contabilidade, leiloeiros, juntas, cartório e o que a equipe escreve à mão têm vagas
// só deles: 10% do teto (de 50 a 200 por dia). Com o teto de 100 (plano grátis) não cabe separar
// mais nada: ficam as 10 vagas que já existiam na margem do cadastro.
const RESERVA_PRIORITARIA = TETO_DIARIO_RESEND >= 500 ? Math.min(200, Math.max(50, Math.floor(TETO_DIARIO_RESEND * 0.1))) : 0;
const ORCAMENTO_ENVIAREMAIL = TETO_DIARIO_RESEND - RESERVA_AUTH - RESERVA_PRIORITARIA;

// O plano também tem franquia MENSAL (50 mil no Pro; o ciclo não segue o mês do calendário). Esgotada
// por campanha, nem a reserva do dia salvaria: o envio em massa para em 90% e o resto fica livre.
const FRANQUIA_MENSAL = (() => { const n = Number(process.env.RESEND_FRANQUIA_MENSAL); return Number.isFinite(n) && n >= 1000 ? Math.floor(n) : TETO_DIARIO_RESEND > 100 ? 50000 : 3000; })();
const TETO_MENSAL_EM_MASSA = Math.floor(FRANQUIA_MENSAL * 0.9);

// ─── VAGA GARANTIDA PARA O TRANSACIONAL (21/11) ──────────────────────────────────────────
// De 16 a 21/11 o teto de 80 estourou todo dia: oportunidades e divulgação saem em lote às
// 11h/13h UTC e comiam a cota inteira; a ativação da Homio (lead que acabou de se inscrever e
// espera o link AGORA) chegava depois e ia para a fila do dia seguinte — 18 represadas.
// Correção sem mudar o contador: o MESMO `emails_uso_dia` com dois tetos. Envio em massa
// (campanha + oportunidades + alerta público) só reserva enquanto o contador está abaixo de
// TETO_EM_MASSA; o transacional reserva até ORCAMENTO_ENVIAREMAIL. Ou seja, as últimas
// RESERVA_TRANSACIONAL vagas do dia são só de quem pediu (ativação, boas-vindas, contrato…).
const RESERVA_TRANSACIONAL = 30;
const TETO_EM_MASSA = ORCAMENTO_ENVIAREMAIL - RESERVA_TRANSACIONAL;
// 'convite_leiloeiro' (04/12): convite às juntas — entra no teto de massa, nunca nas vagas do transacional.
// 'homio_ativacao' e '_lembrete' (13/12): disparo em lote para leads importados da Homio (48 num dia só em 10/12).
// Como o prefixo é 'homio_', a RE_CAMPANHA não pegava e eles comiam as vagas do transacional — em 10/12
// esgotaram o dia e a resposta do dono a uma cliente (caixa_equipe, 18:58) foi recusada e nunca saiu.
const TIPOS_EM_MASSA = new Set(['oportunidades', 'oportunidade_imediata', 'oportunidades_cidade', 'oportunidades_continuar', 'alerta_publico', 'convite_leiloeiro', 'homio_ativacao', 'homio_ativacao_lembrete']);

// ─── ESCRITO À MÃO PELA EQUIPE TEM PRIORIDADE (13/12) ─────────────────────────────────────
// Resposta da equipe a um cliente é rara e não pode esperar o dia seguinte: ela usa também metade
// da margem do cadastro (RESERVA_AUTH). 29/12: a mesma prioridade vale para jurídico, contabilidade,
// leiloeiro e cartório. Convite em lote às juntas (`convite_leiloeiro`) é massa: não entra aqui.
const RE_PRIORITARIO = /^(caixa_equipe|registro_encaminhado|devolutivas_|email_caso_|acompanhamento_|cobranca_posicao|atendimento_advogado|servico_cartorio_)|juridic|contabil|leiloeiro/;
const TETO_PRIORITARIO = ORCAMENTO_ENVIAREMAIL + RESERVA_PRIORITARIA + Math.floor(RESERVA_AUTH / 2);
export function ehEnvioPrioritario(tipo) {
  return !ehEnvioEmMassa(tipo) && RE_PRIORITARIO.test(String(tipo || ''));
}
export function tetoDoDia(tipo) {
  return ehEnvioEmMassa(tipo) ? TETO_EM_MASSA : ehEnvioPrioritario(tipo) ? TETO_PRIORITARIO : ORCAMENTO_ENVIAREMAIL;
}
export function ehEnvioEmMassa(tipo) {
  // convite_/lembrete_ de lançamento (29/12): o tipo leva a data (`convite_lanc-20270105`), então não cabe na lista.
  return ehCampanha(tipo) || TIPOS_EM_MASSA.has(String(tipo || '')) || /^(convite|lembrete)_lanc-/.test(String(tipo || ''));
}

// Quantos e-mails (por este helper OU por qualquer outro caminho que grave em `emails_log`,
// como `enviar-alertas-cron.js`) já saíram desde a meia-noite UTC — que é a janela que o
// Resend usa pro teto diário. `null` = não consegui checar; tratado como "sem margem" pelo
// chamador (fail-closed aqui, ao contrário do resto do arquivo, porque estourar a cota real
// bloqueia o cadastro de cliente novo pra todo mundo, não só um envio nosso).
async function enviadosHojeUTC() {
  if (!SB_URL || !SB_KEY) return null;
  try {
    const inicioDia = new Date();
    inicioDia.setUTCHours(0, 0, 0, 0);
    const r = await fetch(
      `${SB_URL}/rest/v1/emails_log?select=id&status=in.(enviado,entregue)&enviado_em=gte.${inicioDia.toISOString()}`,
      {
        method: 'HEAD',
        headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, Prefer: 'count=exact' },
        signal: AbortSignal.timeout(4000),
      },
    );
    if (!r.ok) return null;
    const total = Number(String(r.headers.get('content-range') || '').split('/').pop());
    return Number.isFinite(total) ? total : null;
  } catch { // padrao-ok: falha de rede vira null de propósito — orcamentoRestanteHoje() trata null como "sem margem" (fail-closed, ver comentário acima)
    return null;
  }
}

// Exportado para `enviar-alertas-cron.js` e `drenar-fila-emails-cron.js` — usar SÓ como
// leitura informativa (ex.: decidir se vale a pena nem começar um lote). NÃO é mais o gate
// que decide se um envio individual pode sair: ver `reservarOrcamentoEmail` abaixo.
// `teto` (29/12): a drenagem passa o dos prioritários, senão o que eles têm na fila esperaria o dia seguinte.
export async function orcamentoRestanteHoje(teto = ORCAMENTO_ENVIAREMAIL) {
  const enviados = await enviadosHojeUTC();
  if (enviados == null) return 0; // não sei quanto já saiu → melhor represar que estourar
  return Math.max(0, teto - enviados);
}

// Envios dos últimos 31 dias (cobre qualquer ciclo mensal do Resend). Guardado por 5 min: o lote
// de campanha não lê o banco a cada pessoa. `null` = não consegui ler (o envio em massa espera).
let cicloLido = { em: 0, total: null };
async function usoDoCiclo() {
  if (cicloLido.total != null && Date.now() - cicloLido.em < 300000) return cicloLido.total;
  const desde = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const r = await fetch(`${SB_URL}/rest/v1/emails_uso_dia?select=reservado&dia=gte.${desde}`, {
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` }, signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) { console.error('[email] uso mensal HTTP', r.status); return null; }
  const linhas = await r.json();
  if (!Array.isArray(linhas)) return null;
  cicloLido = { em: Date.now(), total: linhas.reduce((s, l) => s + (Number(l.reservado) || 0), 0) };
  return cicloLido.total;
}

// ─── RESERVA ATÔMICA (14/09) ──────────────────────────────────────────────────────────────
// `orcamentoRestanteHoje()` é uma LEITURA (conta emails_log) — três chamadores independentes
// (esta função, `enviar-alertas-cron.js` num loop de minutos, `drenar-fila-emails-cron.js`)
// cada um lia sua própria foto do orçamento e decidia sozinho, sem trava nenhuma entre eles.
// Enquanto o cron de alertas processa um lote, os outros dois continuam vendo uma contagem
// que ainda não reflete os envios em andamento — e cada um, isoladamente, "tinha margem".
// Resultado real (13/09): 4 e-mails devolvidos pelo Resend com "daily email sending quota"
// mesmo com o represamento ativo. MESMA classe de bug do Bright Data (sub-cota em memória,
// sem reserva — ver api/_brightdata.js), MESMA correção: um único INSERT...ON CONFLICT...WHERE
// no banco, que soma e checa o teto na MESMA operação — dois chamadores concorrentes não
// conseguem os dois passar pelo mesmo slot. Todo envio de verdade (`enviarEmail`, o loop de
// `enviar-alertas-cron.js`, a drenagem da fila) precisa reservar AQUI antes de mandar.
// `tipo` decide o teto (ver TETO_EM_MASSA). Sem tipo = transacional, de propósito: um envio
// novo sem categoria não pode ficar sem vaga por ter esquecido de dizer o que é.
export async function reservarOrcamentoEmail(tipo) {
  if (!SB_URL || !SB_KEY) return { permitido: false, motivo: 'sem_credencial' };
  try {
    if (ehEnvioEmMassa(tipo)) {
      const mes = await usoDoCiclo();
      if (mes == null) return { permitido: false, motivo: 'uso_mensal_ilegivel' };
      if (mes >= TETO_MENSAL_EM_MASSA) return { permitido: false, motivo: 'franquia_mensal_reservada', reservado: mes, teto: TETO_MENSAL_EM_MASSA };
    }
    const r = await fetch(`${SB_URL}/rest/v1/rpc/reservar_orcamento_email`, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_teto: tetoDoDia(tipo) }),
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return { permitido: false, motivo: 'rpc_indisponivel', detalhe: `HTTP ${r.status}` };
    const j = await r.json().catch(() => null);
    if (!j || typeof j !== 'object') return { permitido: false, motivo: 'rpc_sem_corpo' };
    return j;
  } catch (e) { // fail-closed: não saber se há margem é tratado como "sem margem"
    return { permitido: false, motivo: 'rpc_indisponivel', detalhe: String(e?.message || e).slice(0, 120) };
  }
}

// Represa um e-mail que não coube no orçamento de hoje. Guarda o payload inteiro pra
// `drenar-fila-emails-cron.js` chamar `enviarEmail` de novo amanhã — inclusive reaplicando a
// supressão (a lista pode ter mudado entre hoje e o dia do envio real).
async function enfileirar({ to, cc, subject, html, text, replyTo, headers, meta }) {
  if (!SB_URL || !SB_KEY) return false;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/emails_fila`, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        destinatario: (Array.isArray(to) ? to : [to]).filter(Boolean).join(','),
        cc: cc?.length ? (Array.isArray(cc) ? cc : [cc]) : null,
        assunto: (subject || '').slice(0, 300),
        html: html || null,
        texto_plano: text || null,
        reply_to: (Array.isArray(replyTo) ? replyTo.filter(Boolean).join(', ') : replyTo) || null,
        tipo: meta?.tipo || null,
        user_id: meta?.userId || null,
        // #671 (22/12): sem isto a campanha represada saía sem List-Unsubscribe one-click.
        headers: headers && Object.keys(headers).length ? headers : null,
      }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

// Registra o histórico de e-mails enviados (o Resend só retém por tempo limitado).
// Só metadados — assunto/tipo/status, nunca o corpo. Best-effort: NUNCA quebra o
// envio. Alimenta o card "E-mails recebidos" do Cliente 360.
async function registrarEmailLog(rows) {
  if (!SB_URL || !SB_KEY || !rows?.length) return;
  try {
    await fetch(`${SB_URL}/rest/v1/emails_log`, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify(rows),
    });
  } catch { /* histórico é best-effort */ }
}

// ─── SUPRESSÃO: NÃO INSISTIR EM ENDEREÇO PROVADAMENTE MORTO (27/08) ──────────────────────
// Ver `supabase/migrations/emails_supressao_nao_insistir_em_endereco_morto.sql` para o
// porquê e para as três regras. Aqui só se LÊ a decisão que o banco já tomou.
//
// O GATE VALE POR PADRÃO, e a lista abaixo é a exceção. A direção importa: um tipo NOVO de
// e-mail nasce coberto pelo gate, e o pior que acontece é não insistir num endereço que já
// provou não existir — nada se perde, porque ele não chegaria de qualquer forma. A direção
// contrária (nasce liberado) deixaria cada disparo novo escapar em silêncio, que é o defeito
// que este arquivo está consertando.
//
// Entra na lista o que é JURÍDICO, FINANCEIRO ou de SEGURANÇA DA CONTA: aqui a tentativa
// vale mesmo com pouca chance de chegar, e o custo de reputação de um envio único é baixo
// perto do de engolir um contrato ou um aviso de acesso indevido.
// MANTER EM SINCRONIA com public.qa_invariantes_supressao() (migração qa_supressao_respeita_tipos_isentos.sql).
const SUPRESSAO_NAO_SE_APLICA = new Set([
  'contrato', 'assinatura', 'parecer_juridico', 'juridica_preliminar', 'honorario_exito',
  'pagamento', 'estorno', 'estorno_comissao', 'kyc_documento', 'boas_vindas',
]);

// Devolve { suprimidos:Set, verificado:boolean }.
// `verificado:false` NÃO é "está limpo" — é "não consegui checar", e quem chama registra a
// diferença. Fundir os dois seria a forma de falha nº 1 do CLAUDE.md dentro do próprio
// conserto que existe para evitá-la.
// Exportado porque NEM TODO ENVIO PASSA POR `enviarEmail` — `enviar-alertas-cron.js` chama a
// API do Resend direto, e é justamente ele que manda o `oportunidades`, o maior volume da
// casa e o disparo que reincidiu nos dois endereços com bounce. Um gate que cobrisse só este
// helper teria cara de conserto sem pegar o principal ofensor.
export async function consultarSupressao(destinos, tipo) {
  const vazio = new Set();
  if (SUPRESSAO_NAO_SE_APLICA.has(tipo || '')) return { suprimidos: vazio, verificado: true };
  if (!SB_URL || !SB_KEY || !destinos.length) return { suprimidos: vazio, verificado: false };
  try {
    // RPC com ARRAY no CORPO, e não lista na URL. Endereço com '+' (user+tag@gmail.com) vira
    // ESPAÇO ao decodificar uma query string: o filtro não casaria e o endereço suprimido
    // passaria — em silêncio, que é justamente o defeito que este gate existe para fechar.
    const r = await fetch(`${SB_URL}/rest/v1/rpc/emails_suprimidos`, {
      method: 'POST',
      headers: {
        apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_destinatarios: destinos.map((d) => String(d).toLowerCase()) }),
      signal: AbortSignal.timeout(4000),
    });
    // `.ok` checado de propósito: o PostgREST devolve 4xx com corpo JSON, e um `.json()`
    // direto viraria lista vazia — ou seja, "ninguém suprimido" por causa de um erro.
    if (!r.ok) return { suprimidos: vazio, verificado: false };
    const linhas = await r.json();
    if (!Array.isArray(linhas)) return { suprimidos: vazio, verificado: false };
    return { suprimidos: new Set(linhas.map((l) => String(l.destinatario).toLowerCase())), verificado: true };
  } catch {
    return { suprimidos: vazio, verificado: false };
  }
}

// Campanha = o que o cliente não pediu: divulgação, ativação, convite/reforço de live, campanhas,
// lançamento. MESMA regex da função `email_campanha_permitida` no banco. Lembrete de live a
// quem se INSCREVEU, boas-vindas, contrato, pagamento etc. não casam — e não são limitados.
const RE_CAMPANHA = /^(ativacao|divulgacao_|convite_live|live_reforco|campanha_|lancamento_)/;
export function ehCampanha(tipo) {
  const t = String(tipo || '');
  return RE_CAMPANHA.test(t) && !/_teste$/.test(t);
}

// true = pode · false = limite da semana atingido · null = não consegui verificar.
async function campanhaPermitida(userId) {
  if (!SB_URL || !SB_KEY) return null;
  try {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/email_campanha_permitida`, {
      method: 'POST',
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_user_id: userId }),
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) { console.error('[email] email_campanha_permitida HTTP', r.status); return null; }
    const v = await r.json();
    return v === true ? true : v === false ? false : null;
  } catch (e) {
    console.error('[email] email_campanha_permitida erro', e?.message);
    return null;
  }
}

// meta (opcional): { tipo, userId } — categoriza e vincula o e-mail ao cliente.
// Checa o orçamento diário ANTES de tudo; represa em `emails_fila` quando estoura. Quem
// precisa mandar de verdade AGORA e já sabe que o orçamento permite (o cron que drena a
// fila, logo abaixo) chama `enviarEmailAgora` direto — nunca esta função, senão um segundo
// estouro no meio da drenagem re-enfileiraria o MESMO e-mail como uma linha nova.
// `idempotencyKey` (25/09): o MESMO pedido repetido (toque duplo, retry) sai UMA vez — o Resend
// devolve o envio original por 24 h em vez de mandar de novo.
export async function enviarEmail({ from, to, cc, bcc, subject, html, text, attachments, replyTo, headers, meta, idempotencyKey, semFila = false, inbox = null }) {
  const destinos = (Array.isArray(to) ? to : [to]).filter(Boolean);
  // LIMITE SEMANAL DE CAMPANHA (24/09, pedido do dono — ver api/_cadencia.js e a migração
  // cadencia_por_segmento.sql). Gratuito: 1 campanha/semana e no máximo 2 e-mails/semana
  // somando as oportunidades (que têm prioridade); pagante: 2 campanhas/semana. Checado ANTES
  // do orçamento: e-mail barrado aqui não consome cota nem vai para a fila.
  if (meta?.userId && ehCampanha(meta?.tipo)) {
    const permitida = await campanhaPermitida(meta.userId);
    if (permitida === false) {
      await registrarEmailLog(destinos.map((dest) => ({
        user_id: meta.userId,
        destinatario: String(dest).toLowerCase().slice(0, 200),
        assunto: (subject || '').slice(0, 300),
        tipo: meta.tipo,
        status: 'limitado',
        erro: 'limite semanal de campanha do cliente (app_config.cadencia_email)',
      })));
      // Diz QUAL "não" (como o `suprimido`): quem chama não pode contar como entregue, nem
      // gritar "falha de envio" por uma decisão de cadência.
      return { ok: false, error: 'limite_semanal', limitado: true };
    }
    // null = não consegui checar → envia (derrubar campanha por um soluço do banco seria pior
    // que um e-mail a mais), mas deixa rastro no log do servidor.
    if (permitida === null) console.error('[email] limite semanal de campanha NÃO verificado — enviado assim mesmo', meta.userId, meta.tipo);
  }
  const reserva = await reservarOrcamentoEmail(meta?.tipo);
  if (!reserva.permitido) {
    // `semFila` (09/10): a fila não guarda anexo nem remetente — e-mail COM anexo represado sairia
    // amanhã sem o arquivo e por outro endereço. Quem pede isto prefere a recusa agora.
    // Cco (23/11) também não cabe na fila: represado, sairia SEM as cópias ocultas — recusa agora.
    // Inbox (04/12): a fila mandaria pelo /emails comum, FORA do fio do Inbox — recusa agora.
    if (semFila || bcc?.length || inbox) {
      await registrarEmailLog(destinos.map((dest) => ({
        user_id: meta?.userId || null, destinatario: String(dest).toLowerCase().slice(0, 200),
        assunto: (subject || '').slice(0, 300), tipo: meta?.tipo || null, status: 'limitado',
        erro: 'orcamento diario do Resend excedido — e-mail com anexo nao vai para a fila',
      })));
      return { ok: false, error: 'orcamento_diario_excedido', enfileirado: false };
    }
    const enfileirou = await enfileirar({ to: destinos, cc, subject, html, text, replyTo, headers, meta });
    await registrarEmailLog(destinos.map((dest) => ({
      user_id: meta?.userId || null,
      destinatario: String(dest).toLowerCase().slice(0, 200),
      assunto: (subject || '').slice(0, 300),
      tipo: meta?.tipo || null,
      status: 'enfileirado',
      erro: enfileirou ? 'orcamento diario do Resend excedido — represado p/ envio no dia seguinte' : 'orcamento excedido E falha ao enfileirar — e-mail perdido',
    })));
    return { ok: false, error: 'orcamento_diario_excedido', enfileirado: enfileirou };
  }
  return enviarEmailAgora({ from, to, cc, bcc, subject, html, text, attachments, replyTo, headers, meta, idempotencyKey, inbox });
}

// ── ANEXO POR LINK É BAIXADO AQUI (16/10) ───────────────────────────────────────────────────
// Antes, anexo com `path` ia para o Resend buscar sozinho no ato do envio. Quando a busca falha
// (link do leiloeiro com login, tempo, arquivo grande), o Resend DESCARTA o anexo sem erro — e
// nós gravávamos `enviado: true`. Auditoria de 16/10: 4 de 11 e-mails com anexo saíram faltando
// documento (dois "Apoio jurídico"/"Contato" de 15/10 sem matrícula e edital; um com ZERO de
// 2 e outro com ZERO de 5). Agora o servidor baixa cada arquivo e manda o CONTEÚDO: o que não
// baixou fica de fora E É DITO (`anexos_status`), para a tela avisar e o registro não mentir.
// Limite do Resend: 40 MB por e-mail DEPOIS do base64 (+33%) → 28 MB de arquivo, folgado.
const ANEXO_MAX_BYTES = 20 * 1024 * 1024;
const ANEXOS_MAX_TOTAL = 28 * 1024 * 1024;

// base64 sem Buffer: os envios rodam em edge (sem Buffer) e em Node.
function paraBase64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function materializarAnexos(attachments) {
  const baixados = await Promise.all(attachments.map(async (a) => {
    if (!a?.path || a.content) return { a, ok: true };
    try {
      // 19/10: a URL vem da coleta dos leiloeiros (lote.anexos) — redirect:'follow' sem revalidar cada hop
      // era porta de SSRF (302 → 169.254.169.254 / rede interna). Mesmo cuidado dos leitores de edital.
      const r = await fetchExternoSeguro(a.path, {
        signal: AbortSignal.timeout(15000), manterCookies: true,
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BidProBot/1.0)', Accept: '*/*' },
      });
      if (!r.ok) return { a, ok: false, motivo: `o arquivo não abriu (HTTP ${r.status})` };
      const tipo = (r.headers.get('content-type') || '').split(';')[0].trim();
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (!bytes.length) return { a, ok: false, motivo: 'arquivo vazio' };
      if (bytes.length > ANEXO_MAX_BYTES) return { a, ok: false, motivo: `arquivo de ${Math.round(bytes.length / 1048576)} MB, acima do limite por anexo` };
      if (/text\/html/i.test(tipo) && !/\.html?$/i.test(a.filename || '')) return { a, ok: false, motivo: 'o link devolveu uma página (exige login?), não o arquivo' };
      return { a, ok: true, bytes, tipo };
    } catch (e) {
      return { a, ok: false, motivo: e?.name === 'TimeoutError' ? 'tempo esgotado ao baixar o arquivo' : /^ssrf_/.test(String(e?.message)) ? 'endereço do arquivo recusado por segurança' : String(e?.message || e).slice(0, 120) };
    }
  }));
  const prontos = [];
  const status = [];
  let total = 0;
  for (const b of baixados) {
    const nome = b.a?.filename || 'anexo';
    if (!b.ok) { status.push({ nome, enviado: false, motivo: b.motivo }); continue; }
    if (!b.bytes) { prontos.push(b.a); status.push({ nome, enviado: true }); continue; }
    if (total + b.bytes.length > ANEXOS_MAX_TOTAL) { status.push({ nome, enviado: false, motivo: 'a soma dos anexos passou do limite do e-mail' }); continue; }
    total += b.bytes.length;
    const { path, ...resto } = b.a; // eslint-disable-line no-unused-vars
    prontos.push({ ...resto, content: paraBase64(b.bytes), ...(resto.content_type || !b.tipo ? {} : { content_type: b.tipo }) });
    status.push({ nome, enviado: true });
  }
  return { prontos, status };
}

// Envio de verdade, sem checar orçamento (quem chama já garantiu isso). Exportado só para
// `drenar-fila-emails-cron.js` — todo o resto deve chamar `enviarEmail`.
export async function enviarEmailAgora({ from, to, cc, bcc, subject, html, text, attachments, replyTo, headers, meta, idempotencyKey, inbox = null }) {
  const destinos = (Array.isArray(to) ? to : [to]).filter(Boolean);
  if (!RESEND_KEY) {
    // Sem a key não sai e-mail nenhum — e, sem este registro, isso era INVISÍVEL (o return
    // acontecia antes do log). Um problema de configuração precisa aparecer no 360/health-check.
    await registrarEmailLog(destinos.map((dest) => ({
      user_id: meta?.userId || null,
      destinatario: String(dest).toLowerCase().slice(0, 200),
      assunto: (subject || '').slice(0, 300),
      tipo: meta?.tipo || null,
      status: 'falha',
      erro: 'RESEND_API_KEY ausente',
    })));
    return { ok: false, error: 'sem_resend' };
  }
  // ─── O GATE ────────────────────────────────────────────────────────────────────────────
  const { suprimidos, verificado } = await consultarSupressao(destinos, meta?.tipo);
  const permitidos = destinos.filter((d) => !suprimidos.has(String(d).toLowerCase()));
  const barrados = destinos.filter((d) => suprimidos.has(String(d).toLowerCase()));

  // Toda supressão vira LINHA no emails_log. Um e-mail que deixou de sair sem deixar rastro
  // seria indistinguível de um e-mail que nunca foi pedido — e aí o gate viraria o próximo
  // buraco silencioso, em vez do conserto de um.
  if (barrados.length) {
    await registrarEmailLog(barrados.map((dest) => ({
      user_id: meta?.userId || null,
      destinatario: String(dest).toLowerCase().slice(0, 200),
      assunto: (subject || '').slice(0, 300),
      tipo: meta?.tipo || null,
      status: 'suprimido',
      erro: 'endereco na lista de supressao (bounce permanente/repetido ou reclamacao)',
    })));
  }
  if (!permitidos.length) {
    // Diz QUAL "não" — como `e.semCota` no freio do Bright Data. Carimbar `ok:true` aqui
    // faria o chamador contar como entregue algo que não saiu; carimbar só `ok:false` sem o
    // motivo faria um cron de alerta gritar "falha de envio" onde houve decisão correta.
    return { ok: false, error: 'suprimido', suprimido: true, destinatarios_suprimidos: barrados.length };
  }

  const payload = {
    from: from || 'BidPro Brasil <noreply@bidprobrasil.com.br>',
    to: permitidos,
    subject,
  };
  if (cc?.length) payload.cc = Array.isArray(cc) ? cc : [cc];
  if (bcc?.length) payload.bcc = Array.isArray(bcc) ? bcc : [bcc]; // Cco (23/11): só a caixa da equipe usa
  if (html) payload.html = html;
  if (text) payload.text = text;
  if (replyTo) payload.reply_to = replyTo;
  if (headers) payload.headers = headers;
  // `anexos_status` tem a MESMA ordem de `attachments` (nomes repetidos são comuns: "Documento.pdf" ×3).
  let anexosStatus = null;
  if (attachments?.length) {
    const m = await materializarAnexos(attachments);
    anexosStatus = m.status;
    if (m.prontos.length) payload.attachments = m.prontos;
  }

  let out;
  if (inbox?.endereco) {
    // INBOX DO RESEND (04/12): mesmo portão (supressão, anexos baixados aqui, registro), outro transporte.
    out = await enviarPeloInbox(inbox, payload, idempotencyKey);
    if (out.ok) registrarUso('resend', 'email', { unidades: payload.to.length + (payload.cc?.length || 0) + (payload.bcc?.length || 0) });
    if (anexosStatus) out.anexos_status = anexosStatus;
  } else try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': String(idempotencyKey).slice(0, 256) } : {}) },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      out = { ok: false, error: data?.message || `resend_${res.status}` };
    } else {
      const n = payload.to.length + (payload.cc?.length || 0) + (payload.bcc?.length || 0); // destinatários faturados
      registrarUso('resend', 'email', { unidades: n });
      out = { ok: true, id: data?.id || null };
    }
    if (anexosStatus) out.anexos_status = anexosStatus;
  } catch (e) {
    out = { ok: false, error: String(e?.message || e) };
  }
  // Loga um registro por destinatário (to) — inclusive falhas, p/ auditoria.
  // O `await` é ESSENCIAL, não estilo: sem ele a função serverless respondia e podia ser
  // congelada antes de o insert completar, perdendo o registro de forma intermitente. Foi o
  // que aconteceu com as boas-vindas de 31/07, 01/08 e 02/08 — os e-mails SAÍRAM (uso do
  // Resend registrado no mesmo segundo), mas sumiram do card "E-mails recebidos" do 360.
  await registrarEmailLog(payload.to.map((dest) => ({
    user_id: meta?.userId || null,
    destinatario: String(dest).toLowerCase().slice(0, 200),
    assunto: (subject || '').slice(0, 300),
    tipo: meta?.tipo || null,
    status: out.ok ? 'enviado' : 'falha',
    resend_id: out.ok ? (out.id || null) : null,
    // Envio bem-sucedido em que a supressão NÃO pôde ser consultada fica marcado. O envio é
    // a decisão certa (derrubar e-mail transacional porque o banco piscou seria pior), mas
    // "mandei sem conferir" não pode virar "conferi e estava limpo" — é a diferença que a
    // lista de formas de falha do CLAUDE.md manda nunca apagar.
    erro: out.ok
      ? (verificado ? null : 'enviado sem verificar a lista de supressao')
      : String(out.error || '').slice(0, 300),
  })));
  return out;
}

// ENVIO PELO INBOX DO RESEND (04/12). Dois jeitos, os dois deixam a mensagem no fio do Inbox:
//   { endereco, rascunhoId }          → o rascunho recebe o conteúdo FINAL (o que a tela mostrou) e é enviado;
//   { endereco, threadId, emailId }   → resposta à mensagem `emailId` da conversa `threadId`.
// Rascunho: sem anexo novo, o campo `attachments` NÃO vai — os arquivos que já estão no rascunho ficam.
// Resposta: o Resend escolhe o destinatário (autor, ou o Reply-To dele); cópias vão em cc/bcc.
// In-Reply-To/References/Reply-To são do Resend aqui (mandá-los dá erro), por isso não vão.
async function enviarPeloInbox(inbox, payload, idempotencyKey) {
  const anexos = (payload.attachments || []).map(({ content_id, ...a }) => a); // eslint-disable-line no-unused-vars
  const cabecalhos = Object.fromEntries(Object.entries(payload.headers || {}).filter(([k]) => !/^(in-reply-to|references|reply-to)$/i.test(k)));
  if (inbox.rascunhoId) {
    const campos = {
      to: payload.to, cc: payload.cc?.length ? payload.cc : null, bcc: payload.bcc?.length ? payload.bcc : null,
      subject: payload.subject, text: payload.text || null, html: payload.html || null,
      ...(anexos.length ? { attachments: anexos } : {}),
    };
    const up = await atualizarRascunho(inbox.endereco, inbox.rascunhoId, campos);
    if (!up.ok) return { ok: false, error: `o rascunho do Inbox não aceitou a versão final (${up.erro}) — nada foi enviado` };
    const r = await enviarRascunho(inbox.endereco, inbox.rascunhoId, idempotencyKey);
    return r.ok ? { ok: true, id: r.data?.id || null } : { ok: false, error: r.status === 409 ? 'este rascunho já tinha sido enviado' : r.erro };
  }
  const corpo = {
    subject: payload.subject, text: payload.text, ...(payload.html ? { html: payload.html } : {}),
    ...(payload.cc?.length ? { cc: payload.cc } : {}), ...(payload.bcc?.length ? { bcc: payload.bcc } : {}),
    ...((payload.attachments || []).length ? { attachments: payload.attachments } : {}),
    ...(Object.keys(cabecalhos).length ? { headers: cabecalhos } : {}),
  };
  const r = await responderNoFio(inbox.endereco, inbox.threadId, inbox.emailId, corpo, idempotencyKey);
  return r.ok ? { ok: true, id: r.data?.id || null } : { ok: false, error: r.erro };
}

// E-mail de BOAS-VINDAS + aviso anti-"squatting", disparado UMA vez por conta (em qualquer
// caminho de cadastro). Como o acesso pode ser liberado sem etapa de confirmação, avisamos
// o dono do endereço; se não foi ele, recupera via "Esqueci minha senha" (o link só chega
// no e-mail dele). Best-effort: quem chama trata falha sem derrubar o fluxo.
export async function enviarBoasVindas({ to, nome, origin, userId }) {
  const base = origin || process.env.APP_ORIGIN || 'https://bidprobrasil.com.br';
  const loginUrl = `${base}/#/login`;
  const primeiroNome = String(nome || '').trim().split(' ')[0] || 'Investidor';
  return enviarEmail({
    to,
    subject: 'Bem-vindo(a) ao BidPro Brasil — sua conta foi criada',
    html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#1e293b">
      <h2 style="color:#0D63DB;margin:0 0 12px">Olá, ${primeiroNome}! 👋</h2>
      <p style="font-size:15px;line-height:1.6">Sua conta na <strong>BidPro Brasil</strong> foi criada e já está ativa. Você pode buscar leilões em todo o Brasil, usar a calculadora de arrematação e acessar os materiais.</p>
      <p style="margin:20px 0"><a href="${loginUrl}" style="background:#0D63DB;color:#fff;text-decoration:none;padding:11px 22px;border-radius:8px;font-weight:700;display:inline-block">Acessar minha conta</a></p>
      <div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:12px 16px;font-size:13px;line-height:1.6;color:#9a3412">
        <strong>Não reconhece este cadastro?</strong> Se não foi você quem criou esta conta, alguém pode ter usado o seu e-mail. Você pode assumir o acesso em <a href="${loginUrl}" style="color:#9a3412;font-weight:700">${loginUrl.replace(/^https?:\/\//, '')}</a> usando <strong>"Esqueci minha senha"</strong> (o link de redefinição só chega neste e-mail), ou responder a esta mensagem que ajudamos.
      </div>
      <p style="font-size:12px;color:#94a3b8;margin-top:20px">BidPro Brasil — Leilão &amp; Investimentos</p>
    </div>`,
    text: `Olá, ${primeiroNome}!\n\nSua conta no BidPro Brasil foi criada e já está ativa. Acesse em ${loginUrl}.\n\nNão reconhece este cadastro? Se não foi você, alguém pode ter usado o seu e-mail. Assuma o acesso em ${loginUrl} usando "Esqueci minha senha" (o link só chega neste e-mail), ou responda a esta mensagem.\n\nBidPro Brasil — Leilão & Investimentos`,
    meta: { tipo: 'boas_vindas', userId: userId || null },
  });
}
