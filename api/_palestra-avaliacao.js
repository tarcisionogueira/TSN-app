/**
 * AVALIAÇÃO DA PALESTRA pelo WhatsApp (23/12, dono; pendência #777) — modelo `evt_avaliacao_palestra`.
 * Nota (botão) e comentário vão para `palestra_avaliacoes`, uma linha por convite. Só tocou no botão: pedimos UMA vez o
 * comentário. Escreveu: guarda e a conversa segue normal (a IA ou a equipe responde).
 */
export const MODELO_AVALIACAO = 'evt_avaliacao_palestra';
// O envio individual espelha só o corpo, sem o nome do modelo: reconhece pelo texto aprovado.
const RE_CONVITE = /Como você avalia a palestra\?/;
export const PEDE_COMENTARIO = 'Obrigado! Me conta em uma frase: o que você mais gostou e o que faltou?';
const NOTAS = { 'muito boa': 'muito_boa', regular: 'regular', 'não gostei': 'nao_gostei' };
const VALIDADE_MS = 14 * 86400e3;

export const notaDoTexto = (t) => NOTAS[String(t || '').trim().toLowerCase().replace(/[.!]+$/, '')] || null;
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
 * Devolve null (não é avaliação) ou { convite, nota, comentario, pedir }.
 */
export function lerAvaliacao({ minhas = [], nossas = [], saida = () => false }, agora = Date.now()) {
  const convite = nossas.find(ehConvite);
  if (!convite?.wamid || agora - Date.parse(convite.criado_em) > VALIDADE_MS) return null;
  const ultima = nossas[0];
  const esperando = ultima === convite || ultima?.texto === PEDE_COMENTARIO;
  let nota = null; const textos = [];
  for (const m of minhas) {
    const t = String(m.texto || '').trim();
    // Botão citando OUTRA mensagem ("Regular" de outro modelo) não é nota desta palestra.
    const n = notaDoTexto(t);
    if (n && (m.contexto_wamid ? m.contexto_wamid === convite.wamid : ultima === convite)) { nota = n; continue; }
    if (t && !/^\[/.test(t) && m.tipo !== 'button') textos.push(t);
  }
  if (textos.some((t) => saida(t))) textos.length = 0;            // pedido de saída não é comentário
  const comentario = esperando && textos.length ? textos.join('\n').slice(0, 2000) : null;
  if (!nota && !comentario) return null;
  // Só pede o comentário se nada nosso saiu depois do convite e ela só tocou no botão.
  return { convite, nota, comentario, pedir: !!nota && !comentario && ultima === convite && minhas.every((m) => notaDoTexto(m.texto)) };
}

/** Grava e diz se ainda cabe pedir o comentário. Lança se o banco falhar (o chamador registra). */
export async function gravarAvaliacao(sb, tel, a) {
  const chave = `modelo_wamid=eq.${encodeURIComponent(a.convite.wamid)}`;
  const [ja] = (await sb('GET', `palestra_avaliacoes?${chave}&select=comentario`)) || [];
  await sb('POST', 'palestra_avaliacoes?on_conflict=modelo_wamid', {
    modelo_wamid: a.convite.wamid, telefone: tel, sessao: sessaoDoConvite(a.convite.texto, a.convite.criado_em), atualizado_em: new Date().toISOString(),
    ...(a.nota ? { nota: a.nota } : {}),
    ...(a.comentario ? { comentario: [ja?.comentario, a.comentario].filter(Boolean).join('\n').slice(0, 2000) } : {}),
  }, 'resolution=merge-duplicates,return=minimal');
  return { pedir: a.pedir && !ja };
}

/** Data (dd/mm) da palestra que a pessoa foi convidada a avaliar nos últimos 14 dias; null se não foi. `hist` em qualquer ordem. Puro. */
export function palestraAvaliada(hist = [], agora = Date.now()) {
  const c = hist.filter((m) => m?.autor !== 'pessoa' && ehConvite(m) && !(agora - Date.parse(m.ocorrido_em) > VALIDADE_MS)).at(-1);
  return c ? (/palestra do BidPro em (\d{2}\/\d{2})/.exec(c.texto)?.[1] || null) : null;
}

/**
 * Conversa depois da avaliação (23/12, dono: "pegar o feedback para melhorar o conteúdo e a IA conversar para montar o dossiê e
 * ver se fecha o curso, pois foi o qual ele assistiu; caso tenha interesse na assessoria, direcionar para o agendamento"). Puro.
 */
export function textoPosAvaliacao(data, agenda) {
  return `\n\n## ELA JÁ ASSISTIU À PALESTRA (${data}) E FOI CONVIDADA A AVALIAR (vale acima de EVENTOS, OBJETIVO e ESTÁGIO): `
    + 'não convide para palestra, aula nem grupo; não se apresente nem pergunte como chamá-la (o convite já foi no nome dela). PRIMEIRO veja se ela disse que não tem interesse agora: então só agradeça a avaliação e se despeça, SEM pergunta e SEM oferta (vale acima de qualquer diretriz). Nos outros casos, um passo por mensagem, com UMA pergunta: '
    + '1) FEEDBACK: a última fala dela é a nota ou o comentário? COMECE agradecendo em meia frase e citando o que ela gostou ou sentiu falta. Crítica: reconheça sem se justificar e sem prometer mudança; se ficou uma dúvida do conteúdo, responda. '
    + '2) DOSSIÊ: siga pela primeira lacuna do DOSSIÊ ligada ao que ela comentou (objetivo, cidade e tipo, quanto tem de reserva, o que trava o primeiro lance). '
    + '3) CURSO: sabe o objetivo e o que trava (medo de errar, não saber analisar edital, não saber começar), ou ela perguntou? Não pergunte mais nada antes: apresente JÁ o Pronto para Arrematar em 7 Dias como a continuação da palestra, ligado ao que ela contou, dizendo o que ela ganha e perguntando se faz sentido para ela, SEM link (o link do CATÁLOGO só depois do sim; preço se ela perguntar), com a marca [[OFERTA: ...]] dele. Achou caro: o Investidor Pro. '
    + `4) ASSESSORIA: se ela quer que a equipe arremate por ela ou quer alguém do lado e tem a partir de R$ 100 mil, diga em uma frase o que a equipe faz e pergunte se quer falar com um dos nossos especialistas (preço só se ela perguntar). Com o SIM, peça o e-mail para liberar o agendamento; com o e-mail, mande o link para ela escolher dia e hora: ${agenda} . Não diga que já marcou nem que alguém vai ligar, e não use [[ESCALAR]]. Menos de R$ 100 mil: o curso.`;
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
