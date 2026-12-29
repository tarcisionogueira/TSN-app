/**
 * AVALIAÇÃO DA PALESTRA pelo WhatsApp (23/12, dono; pendência #777) — modelo `evt_avaliacao_palestra`.
 * Nota (botão ou escrita, "Ótima") e comentário vão para `palestra_avaliacoes`, uma linha por convite. Só deu a nota (24/12, dono):
 *   Muito boa          → pergunta do treinamento (OFERTA_POS_NOTA), sem pedir comentário; com o sim, a IA manda o link.
 *   Regular/Não gostei → pede UMA vez o que melhorar (PEDE_COMENTARIO).
 * Escreveu mais que a nota: guarda e a conversa segue normal (a IA ou a equipe responde).
 */
import { semMarcadorVazio } from './_wa-texto.js';
import { perguntaDoProduto } from './_wa-venda.js';
export const MODELO_AVALIACAO = 'evt_avaliacao_palestra';
// O envio individual espelha só o corpo, sem o nome do modelo: reconhece pelo texto aprovado.
const RE_CONVITE = /Como você avalia a palestra\?/;
export const PEDE_COMENTARIO = 'Obrigado pela sinceridade! Me conta em uma frase: o que a gente pode melhorar?';
// Saiu até 24/12; quem ainda responder a ele continua tendo o comentário guardado.
const PEDIDOS = [PEDE_COMENTARIO, 'Obrigado! Me conta em uma frase: o que você mais gostou e o que faltou?'];
// Sem link nem preço, e sem supor que ela viu a oferta (parte saiu antes do fim). Cita o treinamento e termina em pergunta: é o que
// `aceitouProduto` (api/_wa-venda.js) exige para liberar o link no "sim".
export const OFERTA_POS_NOTA = 'Que bom que você gostou! Na palestra você viu o caminho. O que costuma travar depois é sentar sozinho na frente de um edital e saber se aquele imóvel vale o lance. É isso que você pratica no treinamento Pronto para Arrematar em 7 Dias.\n\nVocê já pensou em garantir a sua vaga, faz sentido para você?';
const NOTAS = { 'muito boa': 'muito_boa', regular: 'regular', 'não gostei': 'nao_gostei' };
const VALIDADE_MS = 14 * 86400e3;
const REPETIDA_MS = 2 * 60e3;
// 24/12 (Josefa): escreveu "Otima" antes de tocar no botão, virou comentário e a pergunta seguinte não saiu. Só a frase INTEIRA vale nota.
const ESCRITAS = [
  [/^(?:(?:foi|achei|a palestra foi|palestra) )?(?:muito boa|muito bom|(?:muito )?otim[ao]|excelente|maravilhos[ao]|perfeit[ao]|sensacional|top|show|nota (?:10|dez)|adorei|amei|gostei(?: muito| bastante| demais)?)$/, 'muito_boa'],
  [/^(?:(?:foi|achei) )?(?:regular|mais ou menos|razoavel)$/, 'regular'],
  [/^(?:(?:foi|achei) )?(?:nao gostei|ruim|pessim[ao]|horrivel)$/, 'nao_gostei'],
];
const NAO_FOI = /\bn[ãa]o (?:consegui |pude |deu para )?(?:participar|participei|assistir|assisti|entrar|entrei|ver|vi)\b/i;

export function notaDoTexto(t) {
  const cru = String(t || '').trim().toLowerCase().replace(/[.!]+$/, '');
  if (NOTAS[cru]) return NOTAS[cru];
  const limpo = cru.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (limpo.includes('?')) return null;
  const frase = limpo.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  return ESCRITAS.find(([re]) => re.test(frase))?.[1] || null;
}
export const ehConvite = (m) => RE_CONVITE.test(String(m?.texto || ''));

/** 'palestra em 15/12, sobre' → '2026-12-15' (o ano é o do envio; dezembro avaliado em janeiro volta um ano). */
export function sessaoDoConvite(texto, enviadoEm) {
  const m = /palestra do BidPro em (\d{2})\/(\d{2})\b/.exec(String(texto || ''));
  const env = new Date(enviadoEm);
  if (!m || !Number.isFinite(env.getTime())) return null;
  const [dia, mes] = [Number(m[1]), Number(m[2])];
  if (mes < 1 || mes > 12 || dia < 1 || dia > 31) return null;
  const ano = env.getUTCFullYear() - (mes > env.getUTCMonth() + 1 ? 1 : 0);
  return `${ano}-${m[2]}-${m[1]}`;
}

/**
 * O que estas mensagens dizem sobre a avaliação. `nossas` = as últimas enviadas, da mais nova para a mais antiga. Puro.
 * Devolve null (não é avaliação) ou { convite, nota, comentario, soNota, pedir, ofertar }.
 */
export function lerAvaliacao({ minhas = [], nossas = [], saida = () => false }, agora = Date.now()) {
  const convite = nossas.find(ehConvite);
  if (!convite?.wamid || agora - Date.parse(convite.criado_em) > VALIDADE_MS) return null;
  const ultima = nossas[0];
  const esperando = ultima === convite || PEDIDOS.includes(ultima?.texto);
  let nota = null; const textos = [];
  for (const m of minhas) {
    const t = String(m.texto || '').trim();
    // Botão citando OUTRA mensagem ("Regular" de outro modelo) não é nota desta palestra.
    const n = notaDoTexto(t);
    if (n && (m.contexto_wamid ? m.contexto_wamid === convite.wamid : ultima === convite)) { nota = n; continue; }
    if (t && !/^\[/.test(t) && m.tipo !== 'button') textos.push(t);
  }
  if (textos.some((t) => saida(t) || NAO_FOI.test(t))) textos.length = 0;   // pedido de saída e "não consegui participar" não são comentário
  const comentario = esperando && textos.length ? textos.join('\n').slice(0, 2000) : null;
  if (!nota && !comentario) return null;
  // A pergunta seguinte só sai se nada nosso saiu depois do convite e ela só deu a nota.
  const soNota = !!nota && !comentario && minhas.every((m) => notaDoTexto(m.texto));
  const cabe = soNota && ultima === convite;
  return { convite, nota, comentario, soNota, pedir: cabe && nota !== 'muito_boa', ofertar: cabe && nota === 'muito_boa' };
}

/**
 * Grava e diz o que ainda cabe: pedir o comentário, ofertar, ou nada (`repetida`: a mesma nota outra vez, escrita e depois no botão).
 * Lança se o banco falhar (o chamador registra).
 */
export async function gravarAvaliacao(sb, tel, a, agora = Date.now()) {
  const chave = `modelo_wamid=eq.${encodeURIComponent(a.convite.wamid)}`;
  const [ja] = (await sb('GET', `palestra_avaliacoes?${chave}&select=nota,comentario,atualizado_em`)) || [];
  await sb('POST', 'palestra_avaliacoes?on_conflict=modelo_wamid', {
    modelo_wamid: a.convite.wamid, telefone: tel, sessao: sessaoDoConvite(a.convite.texto, a.convite.criado_em), atualizado_em: new Date(agora).toISOString(),
    ...(a.nota ? { nota: a.nota } : {}),
    ...(a.comentario ? { comentario: [ja?.comentario, a.comentario].filter(Boolean).join('\n').slice(0, 2000) } : {}),
  }, 'resolution=merge-duplicates,return=minimal');
  // Ainda sem resposta nossa: só é repetida se a outra nota acabou de chegar (a pergunta está saindo). Mais velha = o envio falhou, tenta de novo.
  const repetida = !!a.soNota && !!ja?.nota && ja.nota === a.nota && (!(a.pedir || a.ofertar) || agora - Date.parse(ja.atualizado_em) < REPETIDA_MS);
  return { pedir: a.pedir && !repetida, ofertar: a.ofertar && !repetida, repetida };
}

/** Data (dd/mm) da palestra que a pessoa foi convidada a avaliar nos últimos 14 dias; null se não foi. `hist` em qualquer ordem. Puro. */
export function palestraAvaliada(hist = [], agora = Date.now()) {
  const c = hist.filter((m) => m?.autor !== 'pessoa' && ehConvite(m) && !(agora - Date.parse(m.ocorrido_em) > VALIDADE_MS)).at(-1);
  return c ? (/palestra do BidPro em (\d{2}\/\d{2})/.exec(c.texto)?.[1] || null) : null;
}

/**
 * Conversa depois da avaliação. 23/12 (dono): feedback, dossiê e curso; interesse na assessoria vai para o agendamento. 24/12 (dono):
 * "quem marcar muito boa, perguntar se já pensou na oferta, se faz sentido; se disser que faz, encaminhar o link. Pegar o comentário
 * seria mais para regular ou não gostei". `pagante`: já é cliente, não recebe a oferta. Puro.
 */
export function textoPosAvaliacao(data, { pagante = false, critica: c = null } = {}) {
  const cabeca = `\n\n## ELA FOI À PALESTRA (${data}) E FOI CONVIDADA A AVALIAR (vale acima de EVENTOS, OBJETIVO e ESTÁGIO): `
    + 'não convide para palestra, aula nem grupo; não se apresente nem pergunte como chamá-la (o convite já foi no nome dela). PRIMEIRO veja se ela disse que não tem interesse agora: então só agradeça a avaliação e se despeça, SEM pergunta e SEM oferta (vale acima de qualquer diretriz). Disse que NÃO conseguiu participar: não trate como quem assistiu nem peça avaliação; siga pelo DOSSIÊ. Uma pergunta por mensagem. ';
  const ouvir = 'se ela ainda não disse o motivo, pergunte o que a gente pode melhorar. Se já disse, COMECE agradecendo e citando o ponto dela, reconheça sem se justificar e sem prometer mudança e, se ficou uma dúvida do conteúdo, responda em 1 frase';
  if (pagante) return `${cabeca}ELA JÁ É CLIENTE: não ofereça o curso nem o plano que ela já tem. NOTA MUITO BOA: agradeça em uma frase e pergunte em que você pode ajudar agora. NOTA REGULAR OU NÃO GOSTEI (ou crítica): ${ouvir}; depois pergunte em que pode ajudar.`;
  const falta = c?.faltas || [];
  return cabeca
    + 'NOTA MUITO BOA (ou elogio): NÃO peça comentário e NÃO faça pergunta de dossiê antes (nada de "casa ou apartamento?" nem "quanto você tem?"). Trouxe uma dúvida ou uma falta junto: responda a ela em 1 frase e siga para o treinamento na mesma mensagem. Agradeça em meia frase, citando o que ela gostou se ela disse, e, se ainda não falamos do treinamento nesta conversa, apresente JÁ o Pronto para Arrematar em 7 Dias como a continuação da palestra, em 1 ou 2 frases do que ela ganha, e pergunte se já pensou em garantir a vaga e se faz sentido para ela, SEM link, com a marca [[OFERTA: curso]]. '
    + 'JÁ PERGUNTAMOS e ela respondeu: SIM ("faz sentido", "quero", "já pensei, sim") = mande AGORA o link do curso do CATÁLOGO, com 1 frase do que fazer lá, sem outra pergunta antes; perguntou preço ou como funciona = responda e pergunte de novo, em outras palavras; ficou em dúvida ou disse que ainda não = pergunte o que está pesando e responda a isso; achou caro = o Investidor Pro; não quer = não insista. Não invente vaga limitada, prazo nem desconto. '
    + `NOTA REGULAR OU NÃO GOSTEI (ou crítica) (dono, 24 e 27/12): a meta é REVERTER a impressão e levar ao caminho certo. Um passo por mensagem: 1) OUVIR: ${ouvir}. `
    + `2) CONHECER: ${falta.length ? `falta saber ${falta.join('; ')}. Pergunte uma coisa por mensagem, ligada ao que ela comentou, no máximo 3 perguntas. Se com esta mensagem ela completou o que faltava, vá ao passo 3 já.` : 'o DOSSIÊ já tem o essencial: não pergunte mais nada do perfil, vá ao passo 3.'} `
    + (c?.apta ? `3) CONVIDAR${c?.pronto ? ' (É AGORA, nesta mensagem)' : ''}: ela tem o perfil da Assessoria. Diga em uma frase que numa conversa por vídeo o especialista olha o caso DELA (o ponto que ela criticou, a cidade, o objetivo), o que uma palestra para muita gente não faz, e pergunte "Quer falar com um dos nossos especialistas?". A conversa tem até 1 hora: não cite outra duração. Com o SIM, siga os passos seguintes do bloco REUNIÃO COM O ESPECIALISTA. `
      : `3) TREINAMENTO${c?.curso ? ' (É AGORA, nesta mensagem)' : ''}: sem o perfil da Assessoria não há reunião, nem para reverter a crítica: não convide nem cite especialista. Diga em uma frase como o Pronto para Arrematar em 7 Dias resolve o ponto que ela criticou e pergunte se faz sentido para ela, sem link, com a marca [[OFERTA: curso]]. Achou caro: o Investidor Pro. `)
    + 'ASSESSORIA (qualquer nota): se ela quer que a equipe arremate por ela ou quer alguém do lado e já disse a cidade, o objetivo, que quer que a nossa equipe faça por ela e que tem R$ 100 mil ou mais disponíveis hoje, diga em uma frase o que a equipe faz e pergunte se quer falar com um dos nossos especialistas (preço só se ela perguntar); com o SIM, os passos seguintes do bloco REUNIÃO COM O ESPECIALISTA. Não diga que já marcou nem que alguém vai ligar, e não use [[ESCALAR]].';
}

// "Muito boa, gostei dos exemplos": a nota abre a frase e o resto é comentário. Só para conduzir a conversa; o que se grava é notaDoTexto.
const RE_ABRE_BOA = /^(?:(?:foi|achei|a palestra foi) )?(?:muito boa(?! (?:tarde|noite))|muito bom(?! dia)|(?:muito )?otim[ao]|excelente|adorei|amei|gostei (?:muito|bastante|demais))\b/;
const RE_ABRE_BAIXA = /^(?:(?:foi|achei|a palestra foi) )?(?:regular|mais ou menos|razoavel|nao gostei|ruim|pessim[ao]|horrivel)\b/;
function notaQueAbre(t) {
  const limpo = String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  return notaDoTexto(t) || (RE_ABRE_BOA.test(limpo) ? 'muito_boa' : RE_ABRE_BAIXA.test(limpo) ? 'regular' : null);
}
const semPerguntas = (txt) => semMarcadorVazio(txt.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !/\?\s*$/.test(f)).join(' ')).join('\n')).replace(/\n{3,}/g, '\n\n').trim();
const RE_CONVIDOU = /especialista[^?]{0,160}\?/i;
const RE_SEM_INTERESSE = /\b(?:n[ãa]o (?:tenho|h[áa]) (?:mais )?interesse|sem interesse|n[ãa]o quero|agora n[ãa]o|n[ãa]o,? obrigad[oa])\b/i;
/**
 * Onde está a conversa de quem deu nota baixa. `hist` do mais antigo ao mais novo; `faltas` = essencial do dossiê que não sabemos.
 * `apta` = tem o perfil da Assessoria (api/_wa-qualificacao.js). null = não é nota baixa. `pronto` = já ouvimos o motivo e ela tem o perfil: é hora
 * do convite. `curso` = já ouvimos, o dossiê está montado (ou já fizemos 3 perguntas) e ela não tem o perfil: é hora do treinamento (27/12). Puro.
 */
export function situacaoDaCritica(hist = [], faltas = [], apta = false) {
  const i = hist.findLastIndex((m) => m?.autor !== 'pessoa' && ehConvite(m));
  if (i < 0) return null;
  const depois = hist.slice(i + 1);
  const dela = depois.filter((m) => m.autor === 'pessoa').map((m) => String(m.texto || '').trim()).filter(Boolean);
  const nota = dela.map(notaQueAbre).filter(Boolean).at(-1);
  if (!nota || nota === 'muito_boa') return null;
  const nossas = depois.filter((m) => m.autor !== 'pessoa').map((m) => String(m.texto || ''));
  const comentou = dela.some((t) => !notaDoTexto(t));
  const perguntas = nossas.filter((t) => t.includes('?') && !PEDIDOS.includes(t)).length;
  const convidou = nossas.some((t) => RE_CONVIDOU.test(t));
  const recusou = RE_SEM_INTERESSE.test(dela.at(-1) || '');
  const ofertou = nossas.some((t) => /treinamento|pronto para arrematar/i.test(t));
  const conhecida = comentou && !recusou && (!faltas.length || perguntas >= 3);
  return { faltas, comentou, convidou, recusou, apta, ofertou, conhecida, pronto: comentou && !convidou && !recusou && apta, curso: conhecida && !apta && !ofertou };
}

/** Chegou a hora do convite (ou do treinamento, sem o perfil) e a IA fez outra pergunta: a pergunta dela dá lugar à do próximo passo. */
export function garantirConviteDaCritica(resposta, critica) {
  const txt = String(resposta || '');
  if (critica?.curso && txt.trim() && !/treinamento|pronto para arrematar|investidor pro/i.test(txt)) return `${semPerguntas(txt)}\n\n${perguntaDoProduto('curso')}`.trim();
  if (!critica?.pronto || !txt.trim() || /especialista/i.test(txt)) return txt;
  return `${semPerguntas(txt)}\n\nNuma conversa por vídeo dá para olhar o seu caso de perto, o que uma palestra para muita gente não consegue. Quer falar com um dos nossos especialistas?`.trim();
}

/** Elogiou com um comentário junto e a IA respondeu sem falar do treinamento: a pergunta dela dá lugar à da oferta, uma vez. Puro. */
export function garantirOfertaDoElogio(resposta, hist = []) {
  const txt = String(resposta || '');
  if (!txt.trim() || /treinamento|especialista|assessoria|pronto para arrematar/i.test(txt)) return txt;
  const i = hist.findLastIndex((m) => m?.autor !== 'pessoa' && ehConvite(m));
  if (i < 0 || hist.slice(i + 1).some((m) => m.autor !== 'pessoa' && !PEDIDOS.includes(m.texto))) return txt;
  const dela = hist.slice(i + 1).filter((m) => m.autor === 'pessoa').map((m) => String(m.texto || '').trim()).filter(Boolean);
  if (dela.map(notaQueAbre).filter(Boolean).at(-1) !== 'muito_boa' || dela.some((t) => RE_SEM_INTERESSE.test(t) || NAO_FOI.test(t))) return txt;
  return `${semPerguntas(txt)}\n\n${OFERTA_POS_NOTA.replace(/^Que bom que você gostou! /, '')}`.trim();
}

/**
 * SEGUNDO CONTATO de quem avaliou e ficou calado (24/12, dono): Muito boa volta só ao treinamento; nota baixa volta a pedir a opinião ou
 * segue para a reunião (com o perfil da Assessoria) ou para o treinamento. Antes valia o roteiro geral, que sem objetivo ou reserva mandava perguntar o perfil (Alex, Oseias, Josiane).
 * null = a conversa já foi para outro assunto e segue o roteiro geral. Puro.
 */
export function retomadaDaPalestra(hist = [], critica = null) {
  if (critica?.recusou) return null;
  if (critica && 'comentou' in critica) {
    if (!critica.comentou) return { caminho: 'palestra_opiniao' };
    if (critica.apta) return { caminho: 'palestra_reuniao' };
    if (!critica.conhecida && critica.faltas?.length) return { caminho: 'palestra_perfil', falta: critica.faltas[0] };
    return critica.ofertou ? null : { caminho: 'palestra_curso' };
  }
  const i = hist.findLastIndex((m) => m?.autor !== 'pessoa' && ehConvite(m));
  if (i < 0) return null;
  const depois = hist.slice(i + 1);
  if (depois.filter((m) => m.autor === 'pessoa').map((m) => notaQueAbre(m.texto)).filter(Boolean).at(-1) !== 'muito_boa') return null;
  const f = depois.findLastIndex((m) => m.autor === 'pessoa');
  return depois.slice(f + 1).some((m) => /treinamento|pronto para arrematar/i.test(String(m.texto || ''))) ? { caminho: 'palestra_oferta' } : null;
}

/** Resumo por sessão para a tela de Campanhas. Puro. */
export function resumirAvaliacoes(linhas = []) {
  const s = new Map();
  for (const l of linhas) {
    const k = l.sessao || 'sem data';
    const r = s.get(k) || { sessao: k, muito_boa: 0, regular: 0, nao_gostei: 0, comentarios: [] };
    if (l.nota) r[l.nota]++;
    if (l.comentario) r.comentarios.push({ nota: l.nota, nome: l.nome || null, texto: l.comentario });
    s.set(k, r);
  }
  return [...s.values()].sort((a, b) => String(b.sessao).localeCompare(String(a.sessao)));
}
