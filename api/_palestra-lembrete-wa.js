/**
 * LEMBRETE DA PALESTRA PELO WHATSAPP (14/12, dono: "crie um lembrete da palestra por e-mail e por WhatsApp caso ainda
 * esteja na janela das 24 h, esperando não gerar custo").
 *
 * Custo zero: só texto livre, e só para quem escreveu nas últimas 24 h (janela de atendimento da Meta — fora dela só
 * modelo aprovado, que é cobrado; aqui NUNCA se manda modelo). O e-mail do dia já existe em _palestra-fora-homio.js.
 *
 * Quem recebe: conversa do número oficial, sem descadastro, que falou da palestra (palestra/vaga/aula/inscrição/live)
 * nos últimos 21 dias ou foi convidada ao grupo deste lançamento. Uma vez por lançamento (wa_conversas.palestra_lembrete_wa).
 * Quando: no dia (a partir de 12 h antes) até 10 min antes do início; OU na véspera, se a janela da pessoa vai fechar
 * antes do dia: 45 min antes de fechar, ou das 20h às 21h se ela fecha de madrugada. Só das 8h às 21h de Brasília.
 */
import { nomeDeTratamento, tituloCurto, nomeDaConversa } from './_wa-nome.js';
import { jaRetomada } from './_wa-retomada.js';

const H = 3600e3;
// 15/12: quem escrevia no dia recebia o lembrete segundos depois da resposta da IA (Diego: 4 mensagens em 2 min), e a pergunta
// ficava soterrada. Conversa recente espera; perto da hora, só não interrompe quem está falando agora.
const CONVERSA_RECENTE_MS = 2 * H;
const FALANDO_AGORA_MS = 15 * 60e3;
export const LEMBRETE_ANTES_MS = 12 * H;
const VESPERA_MS = 36 * H;
const JANELA_MS = 24 * H;
const FECHANDO_MS = 45 * 60e3;
const ATE_ANTES_MS = 10 * 60e3;
// 23/12: quem disse que não assistiu ou procurou a gravação também está falando dela (Walkyr).
const RE_FALOU_PALESTRA = /palestra|vaga|\baula\b|inscri|\blive\b|\bassisti|grava[çc][ãa]o|transmiss[ãa]o/i;
// 23/12: o Milton recebeu o convite e o lembrete no mesmo minuto; o Walkyr, com 5 min. Mensagem nossa recente já é o lembrete.
const NOSSA_RECENTE_MS = 4 * H;

const horaBrasilia = (ms) => Number(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(new Date(ms))) % 24;
const diaBrasilia = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date(ms));

/** 'dia' | 'vespera' | null — puro, testável. */
export function lembreteWaDevido({ conv, ev, agoraMs = Date.now() }) {
  const dataMs = Date.parse(ev?.data);
  if (!Number.isFinite(dataMs) || !conv) return null;
  if (conv.optout_em || (conv.canal && conv.canal !== 'oficial')) return null;
  if (ev.campanha && conv.palestra_lembrete_wa === ev.campanha) return null;
  if (jaRetomada(conv, agoraMs)) return null;                     // uma mensagem nossa por silêncio (23/12)
  if (Date.parse(conv.ia_pausada_ate || '') > agoraMs) return null; // a equipe conduz
  const ult = Date.parse(conv.ultima_msg_deles_em);
  if (!Number.isFinite(ult)) return null;
  const fechaEm = ult + JANELA_MS;
  if (agoraMs >= fechaEm - 2 * 60e3) return null;               // janela fechada (ou fechando já): custaria
  if (agoraMs >= dataMs - ATE_ANTES_MS) return null;             // começou ou está começando
  const h = horaBrasilia(agoraMs);
  if (h < 8 || h >= 21) return null;                             // não acorda ninguém
  const falta = dataMs - agoraMs;
  if (falta <= LEMBRETE_ANTES_MS) {
    const calada = agoraMs - ult;
    if (falta > CONVERSA_RECENTE_MS && calada < CONVERSA_RECENTE_MS) return null;
    if (falta > ATE_ANTES_MS + FALANDO_AGORA_MS && calada < FALANDO_AGORA_MS) return null;
    return 'dia';
  }
  // Véspera só para quem a janela NÃO alcança o dia: manda quando faltam 45 min para fechar ou, se ela fecha de
  // madrugada, na última hora permitida (20h–21h).
  if (falta <= VESPERA_MS && fechaEm <= dataMs - LEMBRETE_ANTES_MS && (fechaEm - agoraMs <= FECHANDO_MS || h >= 20)) return 'vespera';
  return null;
}

export function falouDaPalestra(textosDaPessoa = []) {
  return textosDaPessoa.some((t) => RE_FALOU_PALESTRA.test(String(t || '')));
}

/** Texto em formato de mensagem curta. Puro, testável. */
export function textoLembreteWa(conv, ev, agoraMs = Date.now()) { // reserva: só quando a IA não conseguiu escrever
  const nome = nomeDeTratamento(nomeDaConversa(conv));
  const ola = nome ? `Oi, ${nome}!` : 'Oi!';
  const dataMs = Date.parse(ev.data);
  const hoje = diaBrasilia(agoraMs) === diaBrasilia(dataMs);
  const amanha = diaBrasilia(agoraMs + 24 * H) === diaBrasilia(dataMs);
  const quando = hoje ? 'é hoje' : amanha ? 'é amanhã' : `é ${ev.diaSemana}, ${ev.dia}`;
  // O título do lançamento costuma vir "Palestra online e gratuita: Como…" e o texto já diz "online e gratuita".
  const tituloLimpo = tituloCurto(ev.titulo);
  const titulo = tituloLimpo ? `"${tituloLimpo}"` : 'gratuita';
  const ondeLink = !ev.sala && ev.grupo && conv.grupo_convidado_link === ev.grupo ? 'O link da sala sai no grupo que já te mandei por aqui.' : ev.sala
    ? `O link da sala: ${ev.sala}`
    : ev.grupo ? `O link da sala é enviado no grupo de quem vai participar: ${ev.grupo}` : 'O link da sala chega por e-mail.';
  return `${ola} A palestra ${titulo} ${quando}, às ${ev.hora}, online e gratuita, com o Tarcísio.\n\n${ondeLink}\n\nVocê vai conseguir assistir?`;
}

/**
 * Uma rodada (chamada pelo cron do whatsapp-responder). `sb(method, path, body, prefer)` e `enviar(tel, texto)` vêm do
 * chamador. Reivindica a conversa ANTES de enviar (dois disparos não lembram duas vezes).
 */
export async function lembrarPalestraWa({ sb, enviar, ev, soTeste = '', agoraMs = Date.now(), limite = 100, compor = null, temTempo = () => true }) {
  const out = { lembretes_palestra: 0 };
  if (!ev?.data || !ev.campanha) return out;
  const dataMs = Date.parse(ev.data);
  if (!(dataMs - agoraMs <= VESPERA_MS && agoraMs < dataMs)) return out;
  const desde = new Date(agoraMs - JANELA_MS).toISOString();
  const cands = await sb('GET', `wa_conversas?canal=eq.oficial&optout_em=is.null&ultima_msg_deles_em=gt.${encodeURIComponent(desde)}`
    + `&or=(palestra_lembrete_wa.is.null,palestra_lembrete_wa.neq.${encodeURIComponent(ev.campanha)})${soTeste}&select=*&limit=${limite}`);
  const vinte1 = new Date(agoraMs - 21 * 24 * H).toISOString();
  for (const conv of cands || []) {
    const tipo = lembreteWaDevido({ conv, ev, agoraMs });
    if (!tipo) continue;
    if (!temTempo()) break;
    const [nossa] = await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(conv.telefone)}&direcao=eq.enviada&select=criado_em&order=criado_em.desc&limit=1`) || [];
    if (agoraMs - Date.parse(nossa?.criado_em || '') < NOSSA_RECENTE_MS) continue;
    const convidado = ev.grupo && conv.grupo_convidado_link === ev.grupo;
    if (!convidado) {
      const falas = await sb('GET', `wa_mensagens?telefone=eq.${encodeURIComponent(conv.telefone)}&autor=eq.pessoa&criado_em=gte.${encodeURIComponent(vinte1)}&select=texto&limit=40`);
      if (!falouDaPalestra((falas || []).map((m) => m.texto))) continue;
    }
    const meu = await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(conv.telefone)}&or=(palestra_lembrete_wa.is.null,palestra_lembrete_wa.neq.${encodeURIComponent(ev.campanha)})&select=telefone`,
      { palestra_lembrete_wa: ev.campanha, palestra_lembrete_wa_em: new Date(agoraMs).toISOString() }, 'return=representation');
    if (!meu?.length) continue;
    try {
      // A IA escreve a partir da conversa; `calar` = veio pela Assessoria, recusou, se despediu ou está irritada: a marca fica e nada sai.
      const r = compor ? await compor(conv).catch((e) => { console.error('[palestra-lembrete-wa] IA não escreveu, vai o texto de reserva:', e?.message || e); return null; }) : null;
      if (r?.calar) { out.lembretes_calados = (out.lembretes_calados || 0) + 1; continue; }
      if (await enviar(conv.telefone, r?.texto || textoLembreteWa(conv, ev, agoraMs))) {
        out.lembretes_palestra++;
        // Continua chamada para o evento: o link individual sai para ela 10 min antes (a sala só manda a quem demonstrou interesse).
        if (r?.texto && !conv.replay_interesse_em) {
          await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(conv.telefone)}`, { replay_interesse_em: new Date(agoraMs).toISOString() }, 'return=minimal')
            .catch((e3) => console.warn('[palestra-lembrete-wa] interesse no link individual não registrado:', e3?.message || e3));
        }
        // O lembrete leva o link do grupo: vale como convite, senão a pessoa recebe o mesmo link de novo logo depois (15/12).
        if (ev.grupo && !ev.sala && !convidado) {
          await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(conv.telefone)}`, { grupo_convidado_em: new Date(agoraMs).toISOString(), grupo_convidado_link: ev.grupo }, 'return=minimal')
            .catch((e3) => console.warn('[palestra-lembrete-wa] convite não registrado (pode repetir):', e3?.message || e3));
        }
      }
    }
    catch (e) {
      // Não enviou: devolve a marca para tentar na próxima rodada (se a janela ainda permitir).
      console.warn('[palestra-lembrete-wa] não enviado:', conv.telefone.slice(-4), e?.message || e);
      await sb('PATCH', `wa_conversas?telefone=eq.${encodeURIComponent(conv.telefone)}`, { palestra_lembrete_wa: null, palestra_lembrete_wa_em: null }, 'return=minimal')
        .catch((e2) => console.error('[palestra-lembrete-wa] marca não devolvida:', e2?.message || e2));
      out.lembretes_falha = (out.lembretes_falha || 0) + 1;
    }
  }
  return out;
}
