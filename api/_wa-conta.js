/**
 * CONTA GRATUITA PELA CONVERSA DO WHATSAPP (11/12, dono): quem chega pelo botão do site (ou já era contato) e não
 * criou conta na tela de Planos pode pedir pela conversa. A IA pergunta se a pessoa quer a conta Explorador sem
 * custo; com o SIM, o nome e o e-mail, ela devolve [[CONTA: nome=...; email=...]] e este módulo cria a conta pela
 * MESMA porta da Homio (`/api/homio-lead?campanha=whatsapp`): conta trancada até o link de ativação mandado ao
 * e-mail (prova de posse), e-mail que já tem conta não é tocado, repetição não cria nada. A campanha `whatsapp` fica
 * fora do funil da Homio/Romualdo (homio-lead.js + migração 20261212q): a conta é do dono.
 *
 * Depois, liga a conversa à conta (wa_conversas.user_id → o dossiê da conversa vai para o perfil na próxima
 * mensagem) e manda à pessoa o resultado REAL — a resposta da IA foi escrita antes de a conta existir.
 */
import { lancamentoAtual, resolverCampanha } from './_lancamento.js';
import { quandoPerto, tituloCurto } from './_wa-nome.js';
const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SVC = process.env.SUPABASE_SERVICE_KEY;
const BASE = process.env.APP_BASE_URL || 'https://bidprobrasil.com.br';

const RE_EMAIL = /^[^\s@<>()[\]\\,;:"]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

/**
 * Lê o marcador [[CONTA: nome=...; email=...]] da resposta da IA. Só vale com e-mail bem formado.
 * [[PALESTRA: nome=...; email=...]] (11/12) é a inscrição na palestra pela conversa — o teste em paralelo do
 * anúncio com destino WhatsApp: entra pela mesma porta da página (campanha `lancamento`), com a origem marcada.
 */
export function lerConta(texto) {
  const s = String(texto || '');
  const p = /\[\[PALESTRA:([^\]]*)\]\]/i.exec(s);
  const m = p || /\[\[CONTA:([^\]]*)\]\]/i.exec(s);
  if (!m) return null;
  const campos = {};
  for (const par of m[1].split(';')) {
    const i = par.indexOf('=');
    if (i > 0) campos[par.slice(0, i).trim().toLowerCase()] = par.slice(i + 1).trim();
  }
  const email = String(campos.email || '').toLowerCase().slice(0, 160);
  if (!RE_EMAIL.test(email)) return null;
  const nome = String(campos.nome || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  return { email, nome, ...(p ? { palestra: true } : {}) };
}

async function sb(path, opts = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SVC, Authorization: `Bearer ${SVC}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  if (!r.ok) throw new Error(`${path.split('?')[0]} HTTP ${r.status}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}

/**
 * Cria (ou reconhece) a conta e devolve { situacao, texto } — `texto` é a mensagem a mandar à pessoa, ou null.
 * Nunca lança: falha vira situacao 'erro' com o motivo, e o texto diz à pessoa que a equipe vai concluir.
 */
export async function criarContaPeloWhatsapp(tel, conta) {
  let utmPedido = null; // #671: vai junto para a fila se falhar, para o reenvio não trocar ctwa/ia por 'fila'
  try {
    const [conv] = (await sb(`wa_conversas?telefone=eq.${encodeURIComponent(tel)}&select=user_id,nome,origem`)) || [];
    // Conta: cliente reconhecido não cria nada. Palestra: inscreve mesmo assim (a porta reconhece a conta existente).
    if (conv?.user_id && !conta.palestra) return { situacao: 'ja_ligado', texto: null };
    const segredo = process.env.HOMIO_WEBHOOK_SECRET;
    if (!segredo) return { situacao: 'erro', motivo: 'HOMIO_WEBHOOK_SECRET ausente', texto: textoFalha() };

    // Data da palestra vem da fonte única (12/12) — nada de dia escrito à mão.
    // 13/12 (bug bounty): "não há palestra futura" e "não consegui ler a configuração" eram o MESMO null, e os dois
    // inscreviam na campanha genérica `lancamento` com a promessa "assim que a data sair, você recebe o aviso". Depois
    // do lançamento de 15/12 nenhum cron lê a genérica (os novos são `lanc-AAAAMMDD` e o _palestra-fora-homio filtra
    // pela campanha do lançamento vigente): a promessa não tinha quem cumprisse. Agora:
    //  - configuração ilegível → fila (a porta resolve a campanha vigente quando ela voltar a ser lida) + texto de falha;
    //  - sem palestra futura → só a conta gratuita (campanha `whatsapp`), com texto que diz que ainda não há data.
    let ev = null;
    if (conta.palestra) {
      try { ev = await lancamentoAtual(); } catch (e) {
        console.warn('[wa-conta] lançamento ilegível:', e?.message || e);
        await enfileirar(conta, tel, 'lancamento');
        return { situacao: 'erro', motivo: `lançamento ilegível: ${String(e?.message || e).slice(0, 120)}`, texto: textoFalha() };
      }
    }
    const semDataPalestra = !!conta.palestra && !ev;
    const campanha = conta.palestra && ev ? (ev.campanha || await resolverCampanha('lancamento')) : 'whatsapp';
    const doAnuncio = conv?.origem?.source_type === 'ad';
    const utm = conta.palestra
      ? { utm_source: doAnuncio ? 'whatsapp_anuncio' : 'whatsapp', utm_medium: doAnuncio ? 'ctwa' : 'ia', utm_campaign: 'ppa7d_whatsapp', utm_content: conv?.origem?.source_id || null }
      : { utm_source: 'whatsapp', utm_medium: 'ia', utm_campaign: 'conta_gratis' };
    utmPedido = utm;
    const r = await fetch(`${BASE}/api/homio-lead?campanha=${encodeURIComponent(campanha)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-homio-secret': segredo },
      body: JSON.stringify({ nome: conta.nome || conv?.nome || '', email: conta.email, telefone: tel, utm }),
      signal: AbortSignal.timeout(25000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      await enfileirar(conta, tel, campanha);
      return { situacao: 'erro', motivo: `homio-lead HTTP ${r.status}: ${String(j?.error || '').slice(0, 120)}`, texto: textoFalha() };
    }

    // Liga a conversa à conta, para o dossiê ir ao perfil — SÓ quando a conta acabou de nascer por este pedido.
    // Conta que JÁ existia não liga (varredura 12/12): digitar o e-mail de outra pessoa não prova ser ela, e ligar
    // punha o dossiê e o plano dela no contexto da IA e mesclava as respostas do desconhecido no perfil dela.
    // Cliente existente continua reconhecido pelo telefone do perfil ou pelo código BP-.
    // 13/12 (bug bounty): `repetido` também NÃO liga. A porta responde {repetido, situacao:'conta_criada'} quando o
    // e-mail JÁ se inscreveu nesta campanha (pela página da Homio, ou por outra conversa): a conta é de quem se
    // inscreveu antes, não de quem digitou o e-mail agora. Antes, só `ja_tinha_conta` barrava, e um desconhecido que
    // digitasse o e-mail de um inscrito da Homio ficava com a conversa ligada à conta dele. Para a pessoa, `repetido`
    // é tratado como "já tem conta": nenhum e-mail de ativação sai de novo, então o texto não promete um.
    const jaTinha = j.situacao === 'ja_tinha_conta' || j.repetido === true;
    const contaNova = !jaTinha && j.situacao === 'conta_criada';
    if (contaNova && !conv?.user_id) {
      // A conta já existe neste ponto: falhar a ligação não pode virar "tive um problema" + fila (o `sb` lança).
      try {
        const [lead] = (await sb(`homio_leads?email=eq.${encodeURIComponent(conta.email)}&campanha=eq.${encodeURIComponent(campanha)}&select=user_id&limit=1`)) || [];
        if (lead?.user_id) await sb(`wa_conversas?telefone=eq.${encodeURIComponent(tel)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ user_id: lead.user_id }) });
      } catch (e) { console.error('[wa-conta] conta criada, mas a conversa não foi ligada a ela:', e?.message || e); }
    }

    if (semDataPalestra) {
      // 13/12: sem palestra futura não há inscrição a fazer nem aviso automático a prometer.
      const contaTxt = jaTinha
        ? `Como o e-mail ${conta.email} já tem conta no BidPro, é só entrar por lá quando quiser.`
        : `Enquanto isso, criei a sua conta gratuita no BidPro: mandei um e-mail para ${conta.email} com o link para você definir a senha.`;
      return { situacao: jaTinha ? 'palestra_sem_data_ja_tinha_conta' : 'palestra_sem_data_conta_criada',
        texto: `Ainda não temos data marcada para a próxima palestra, então não consegui fazer a inscrição agora. ${contaTxt} Quando quiser saber se já saiu a data, é só me perguntar aqui.` };
    }
    if (conta.palestra) {
      const conta2 = jaTinha
        ? `Como você já tem conta no BidPro com o e-mail ${conta.email}, é só entrar por lá quando quiser.`
        : `Também criei a sua conta gratuita no BidPro: mandei um e-mail para ${conta.email} com o link para você definir a senha. Vale ativar antes da palestra, para acompanhar com a plataforma aberta.`;
      return { situacao: jaTinha ? 'palestra_ja_tinha_conta' : 'palestra_inscrita',
        texto: `Pronto, sua vaga na palestra "${tituloCurto(ev.titulo) || 'Como ficar pronto para arrematar em 7 dias'}" está garantida: ${quandoPerto(ev.data) || ev.curto}. ${conta2} Qualquer dúvida até lá, é só me chamar aqui.` };
    }
    if (jaTinha) {
      return { situacao: 'ja_tinha_conta', texto: `Vi aqui que o e-mail ${conta.email} já tem conta no BidPro. É só entrar em ${BASE}/login com ele. Se não lembrar a senha, use "Esqueci minha senha" na tela de entrada.` };
    }
    return { situacao: 'conta_criada', texto: `Pronto! Criei a sua conta gratuita no BidPro. Mandei um e-mail para ${conta.email} com o link para você definir a sua senha e entrar. Se não aparecer em alguns minutos, olhe a caixa de spam.` };
  } catch (e) {
    if (conta?.email) await enfileirar(conta, tel, conta.palestra ? 'lancamento' : 'whatsapp', utmPedido); // a porta resolve a campanha vigente
    return { situacao: 'erro', motivo: String(e?.message || e).slice(0, 200), texto: textoFalha() };
  }
}

// Falhou agora? Fica na fila e o homio-reenvio-cron conclui em até 10 min (12/12): a promessa feita na
// conversa ("a equipe conclui") passa a ter quem cumpra. Índice único evita duplicar o pedido aberto.
async function enfileirar(conta, tel, campanha, utm = null) {
  try {
    await sb('inscricao_fila', { method: 'POST', headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ email: String(conta.email).trim().toLowerCase(), nome: conta.nome || null, telefone: tel, campanha, origem: 'whatsapp', utm }) });
  } catch (e) {
    // 409 = já há pedido aberto para esse e-mail/campanha (índice único parcial): é o desfecho certo, não erro.
    if (!/HTTP 409/.test(String(e?.message))) console.error('[wa-conta] não enfileirou a inscrição:', e?.message || e);
  }
}

function textoFalha() {
  return 'Tive um problema para criar a sua conta agora. Já avisei a equipe, e ela conclui o cadastro e te avisa por aqui.';
}
