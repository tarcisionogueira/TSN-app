/**
 * RECONHECER QUEM ESCREVE (29/12, dono): "se o número está no sistema, ele deve reconhecer a pessoa, saber o dossiê e o histórico, para não ficar
 * se repetindo". O cadastro era achado e a ficha ia no contexto, mas quem voltava dias depois com "Vim pelo Instagram" ouvia "Aqui é o Fred,
 * assistente virtual…" e a pergunta morar/alugar/revender, já respondida. Duas defesas: um bloco que diz à IA quem é a pessoa e o que ela já contou
 * (inclusive fora das 20 mensagens lidas) e uma conferência da resposta antes do envio. Tudo puro e sem custo; só a refeita chama a IA.
 */
import { assuntoDaPergunta, assuntosSabidos } from './_wa-retomada.js';
import { nomeDeTratamento, limparEscolhido } from './_wa-nome.js';

const H = 3600e3;
const VOLTOU_H = 12;
const ANTES_MAX = 12;
const plano = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const dia = (d) => new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' });
const umaLinha = (t, n) => { const s = String(t || '').replace(/[\r\n]+/g, ' ').replace(/[[\]#`]+/g, ' ').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };
const MIDIA = /^\W*(?:imagem|documento|video|figurinha|sticker|foto|contato|localizacao)\W*$/;

/** Ela já falou, nós respondemos e ela voltou: não cabe apresentação. Campanha nossa seguida da 1ª fala dela NÃO conta. Puro. */
export function jaConversou(mensagens = []) {
  const i = mensagens.findIndex((m) => m.autor_tipo === 'cliente');
  return i >= 0 && mensagens.slice(i + 1).some((m) => m.autor_tipo !== 'cliente');
}

/** Falas dela que ficaram FORA da janela lida pela IA, das mais novas para trás, em ordem. `antigas` = histórico já cortado. Puro. */
export function falasAnteriores(antigas = [], max = ANTES_MAX) {
  const vistas = new Set();
  const uteis = antigas.filter((m) => {
    const p = plano(m?.texto).trim();
    if (m?.autor !== 'pessoa' || p.length < 12 || MIDIA.test(p) || vistas.has(p)) return false;
    vistas.add(p); return true;
  });
  return uteis.slice(-max).map((m) => `${m.ocorrido_em ? `${dia(m.ocorrido_em).slice(0, 5)}: ` : ''}"${umaLinha(m.texto, 160)}"`);
}

/**
 * Bloco "quem é esta pessoa". '' para quem chega pela primeira vez e não tem cadastro. `hist` = janela lida (com ocorrido_em), `antigas` = o que ficou
 * de fora dela, `plano_` = nome do plano, `cursos` = títulos que ela já tem. Puro.
 */
export function textoQuemE({ perfil = null, conv = {}, hist = [], antigas = [], dossie = {}, plano: plano_ = '', cursos = [] } = {}) {
  const todas = [...antigas, ...hist].filter((m) => m?.texto);
  const conversou = jaConversou(todas.map((m) => ({ autor_tipo: m.autor === 'pessoa' ? 'cliente' : 'ia' })));
  if (!perfil && !conversou) return '';
  const nome = limparEscolhido(conv?.nome_tratamento) || nomeDeTratamento(perfil?.nome || '');
  const l = [];
  if (perfil) l.push(`Tem cadastro no BidPro${nome ? ` (${nome})` : ''}${perfil.created_at ? ` desde ${dia(perfil.created_at)}` : ''}${plano_ ? `, plano ${plano_}` : ''}: NÃO diga para se cadastrar nem criar conta.`);
  if (['admin', 'equipe', 'analista'].includes(perfil?.role)) l.push('É da equipe do BidPro. Reconheça pelo nome e converse como com alguém que já conhece a casa.');
  if (cursos.length) l.push(`Já tem acesso a: ${cursos.map((c) => umaLinha(c, 80)).join('; ')}. Não ofereça isso de novo.`);
  if (conversou) {
    // A última fala antes de uma pausa: é dela que se retoma.
    const falas = todas.filter((m) => m.autor === 'pessoa' && m.ocorrido_em);
    const atual = Date.parse(falas.at(-1)?.ocorrido_em || '');
    const corte = falas.findLastIndex((m, i) => i < falas.length - 1 && Date.parse(falas[i + 1].ocorrido_em) - Date.parse(m.ocorrido_em) >= VOLTOU_H * H);
    l.push('Vocês JÁ conversaram: não se apresente ("Aqui é o Fred", "assistente virtual") nem dê boas-vindas de primeira vez.');
    if (corte >= 0 && Number.isFinite(atual)) {
      const ult = falas.slice(0, corte + 1).findLast((m) => plano(m.texto).trim().length >= 12) || falas[corte];
      l.push(`Ela está VOLTANDO: a conversa anterior foi em ${dia(falas[corte].ocorrido_em)}, e uma das últimas coisas que ela disse foi "${umaLinha(ult.texto, 160)}". Responda ao que ela escreveu agora${nome ? `, chamando de ${nome},` : ''} e ligue em meia frase ao que vocês já vinham conversando.`);
    }
  }
  const sabidos = assuntosSabidos(dossie);
  if (sabidos.length) l.push(`Ela já contou ${sabidos.join(', ')} (está no DOSSIÊ): NÃO pergunte isso de novo, nem com outras palavras. Use o que ela contou para dar o próximo passo. Se precisar conferir, afirme em vez de perguntar do zero ("continua com a ideia de revender?").`);
  l.push('Mensagem pronta de anúncio ou de rede social ("Vim pelo Instagram e quero saber mais…") é texto automático do botão: não quer dizer que ela seja nova.');
  l.push('Mostre que lembra com naturalidade, citando UMA coisa que ela contou. Não recite a ficha, não diga que consultou o cadastro e não cite valor em dinheiro que ela não tenha mencionado agora.');
  const antes = falasAnteriores(antigas);
  if (antes.length) l.push(`O que ela disse antes do histórico abaixo (já respondido; é só para você não repetir pergunta):\n  ${antes.join('\n  ')}`);
  return `\n\n## QUEM É ESTA PESSOA (vale acima dos outros blocos; siga):\n- ${l.join('\n- ')}`;
}

const RE_APRESENTACAO = /\baqui e o fred\b|\b(?:eu )?sou o fred\b|\bme chamo fred\b|\bassistente virtual\b/;
const RE_QUEM_E_VOCE = /\bquem (?:e|esta|fala|ta)\b|\brobo\b|\bbot\b|inteligencia artificial|\b(?:e|voce e) (?:uma )?(?:ia|pessoa|humano|gente)\b|\b(?:seu|teu) nome\b|\bcom quem\b|\bfred\b/;
const RE_MUDOU = /\b(?:mud(?:ei|ou|ar|ando)|agora (?:quero|prefiro|penso|estou)|em vez de|na verdade|troc(?:ar|ei)|outra cidade|outro lugar)\b/;

/** Por que esta resposta trata como desconhecida uma pessoa conhecida; null = está certa. Puro. */
export function naoReconheceu(resposta, { mensagens = [], sabidos = [] } = {}) {
  const t = plano(resposta);
  if (!t) return null;
  const ult = plano(mensagens.filter((m) => m.autor_tipo === 'cliente').at(-1)?.conteudo);
  if (jaConversou(mensagens) && RE_APRESENTACAO.test(t) && !RE_QUEM_E_VOCE.test(ult)) return { tipo: 'apresentacao', porque: 'você se apresentou de novo a quem já conversa com você' };
  const assunto = assuntoDaPergunta(resposta);
  if (assunto && sabidos.includes(assunto) && !RE_MUDOU.test(ult)) return { tipo: 'pergunta', porque: `você perguntou ${assunto}, e ela já contou isso (está no DOSSIÊ)` };
  return null;
}
export const instrucaoReconhecer = (falta, resposta) => `sua resposta foi: "${String(resposta || '').slice(0, 700)}". Ela trata a pessoa como desconhecida: ${falta.porque}. Reescreva a mensagem inteira, sem se apresentar e sem perguntar o que o DOSSIÊ já responde, mostrando que lembra dela (bloco QUEM É ESTA PESSOA). Mantenha o resto do conteúdo e, se couber pergunta, faça UMA que avance a partir do que ela já contou. Responda só com a mensagem.`;

const SEGUIR = 'Quer seguir de onde a gente parou ou surgiu outra coisa?';
/** Última linha de defesa (a IA insistiu): tira a apresentação e a pergunta já respondida. Preserva linhas de lista e links. Puro. */
export function semDesconhecer(resposta, { mensagens = [], sabidos = [] } = {}) {
  let txt = String(resposta || '');
  const tirar = (fora) => txt.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !fora(f)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  for (let i = 0; i < 2; i += 1) {
    const falta = naoReconheceu(txt, { mensagens, sabidos });
    if (!falta) break;
    txt = falta.tipo === 'apresentacao' ? tirar((f) => RE_APRESENTACAO.test(plano(f)) && !/\?\s*$/.test(f) && !/https?:/.test(f)) : tirar((f) => sabidos.includes(assuntoDaPergunta(f)));
    if (falta.tipo === 'pergunta' && !txt.includes('?')) txt = `${txt}${txt ? '\n\n' : ''}${SEGUIR}`;
  }
  return txt || SEGUIR;
}
