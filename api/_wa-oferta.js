/**
 * O PRODUTO QUE CABE NA PESSOA (30/12, arena, ação 6): o código escolhe, a IA só escreve. Antes a escolha era só do prompt, e saíram o curso
 * para quem tinha apenas a parcela do mês e uma conversa encerrada sem a pessoa, com 90 mil, ouvir o Investidor Pro.
 *
 * Perfil da Assessoria → reunião. Tem reserva, mas não o perfil → curso; recusou → Investidor Pro, uma única vez. Profissional → Investidor Pro.
 * Só tem parcela do mês, ou nada guardado → conta gratuita, sem venda. Falta dado → nenhum produto ainda, a triagem continua.
 * Quem pede preço, link ou o próprio produto recebe o que pediu, sempre. Funções puras.
 */
import { valorEmReais } from './_wa-dossie.js';
import { aceitouProduto } from './_wa-venda.js';
import { semFrases } from './_wa-retomada.js';

const plano = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const RE_CURSO = /treinamento|\bcurso\b|pronto para arrematar/, RE_PRO = /investidor pro/;
const RE_VENDA = /treinamento|\bcurso\b|pronto para arrematar|investidor pro|\be-?book\b|assessoria/;
const RE_PEDIU = /\b(?:preco|quanto custa|quanto (?:e|fica|sai) (?:o|a)|link|curso|treinamento|investidor pro|assinar|assinatura|mensalidade do sistema|e-?book|livro)\b/;
const RE_RECUSOU = /\b(?:nao (?:quero|tenho interesse|vou|posso|consigo|da)|agora nao|achei caro|muito caro|sem condicoes|deixa para depois|mais para frente)\b/;

const RE_SEM_RESERVA = /\bnao (?:tenho|temos) (?:nada|nenhum\w*|dinheiro|reserva|valor|capital|esse valor nem)(?! (?:contra|a perder|de errado|com|haver|a ver))\b|\bsem (?:reserva|dinheiro guardado|nada guardado)\b|\b(?:zero|nada) (?:de (?:reserva|dinheiro)|guardado)\b/;
const RE_POR_MES = /\b(?:por mes|ao mes|mensais|mensal|todo mes|de parcela)\b/;
const RE_RENDA = /\b(?:ganho|salario|renda|recebo|alug\w+|faturo|lucro|pago)\b/;
const RE_VALOR = /(?<![\d.,/])(\d{1,3}(?:\.\d{3})+|\d+(?:,\d+)?)\s*(mil|k|milh(?:ao|oes)|mi)?(?![\d/%a-z])/g;
const RE_TEM_GUARDADO = /\b(?:tenho|temos|guardei|juntei|guardad\w+|disponive\w+|reserva de|de reserva|entrada)\b/;
/** Ela disse que só tem a parcela do mês, ou que não tem nada guardado? A fala mais recente sobre dinheiro vence. Puro. */
export function soTemParcela(falas = []) {
  let so = false;
  for (const [i, f] of falas.entries()) {
    // "Uns 400" e, na mensagem seguinte, "por mês".
    const t = RE_POR_MES.test(plano(f)) && !/\d/.test(f) ? `${plano(falas[i - 1])} ${plano(f)}` : plano(f);
    const valores = [...t.matchAll(RE_VALOR)].map((m) => valorEmReais(m[1] + (m[2] || ''))).filter((v) => v >= 100);
    const mensal = RE_POR_MES.test(t);
    if (RE_SEM_RESERVA.test(t)) so = !valores.some((v) => v >= 5000);
    else if (mensal && !RE_RENDA.test(t) && valores.length === 1 && valores[0] < 5000) so = true;
    else if (!mensal && valores.some((v) => v >= 5000) && RE_TEM_GUARDADO.test(t)) so = false;
  }
  return so;
}

/** 'assessoria' | 'curso' | 'investidor_pro' | 'gratis' | 'nenhum' | null (falta dado). `hist` = [{ nossa, texto }] em ordem. Puro. */
export function produtoQueCabe({ qualif = {}, capital = null, hist = [] } = {}) {
  if (qualif.apta) return qualif.arremateProblema ? null : 'assessoria';
  const ofereceu = (re) => hist.findIndex((m) => m.nossa && String(m.texto).includes('?') && re.test(plano(m.texto)));
  const pro = ofereceu(RE_PRO);
  if (qualif.fora === 'profissional') return pro < 0 ? 'investidor_pro' : 'nenhum';
  if (!(Number(capital) > 0) && soTemParcela(hist.filter((m) => !m.nossa).map((m) => m.texto))) return 'gratis';
  if (!qualif.fora) return null;
  const curso = ofereceu(RE_CURSO);
  const recusou = curso >= 0 && hist.slice(curso + 1).some((m) => !m.nossa && RE_RECUSOU.test(plano(m.texto)));
  return !recusou ? 'curso' : pro < 0 ? 'investidor_pro' : 'nenhum';
}

const COMO = 'Escreva em três partes, no máximo 4 frases: o que ELA contou, com as palavras dela; por que este produto serve para isso; e a pergunta "É isso que você procura?". Sem link antes do sim. ';
const TEXTO = {
  assessoria: 'ASSESSORIA, pela reunião com o especialista. Não ofereça curso nem Investidor Pro.',
  curso: `CURSO (Pronto para Arrematar em 7 Dias). ${COMO.replace('Sem link antes do sim. ', 'Com palestra por vir que ela não recusou, convide para a palestra em vez de mandar o link; sem palestra, o link do curso pode ir junto, uma vez só. ')}Se ela recusar, o próximo e último é o Investidor Pro, uma vez só.`,
  investidor_pro: `INVESTIDOR PRO, uma única vez. ${COMO}Se ela não quiser, agradeça e não ofereça mais nada.`,
  gratis: 'NENHUMA VENDA. Ela só tem a parcela do mês ou ainda não tem nada guardado: não ofereça curso, Investidor Pro, e-book nem Assessoria. Acolha em uma frase e diga que dá para acompanhar os leilões da região dela com a conta gratuita enquanto junta a reserva. Se há palestra gratuita por vir, pode convidar.',
  nenhum: 'NENHUM. Ela já ouviu as ofertas e não quis. Responda só ao que ela disse, sem vender.',
};
/** Bloco do prompt com a escolha já feita. Sem escolha, vazio. Puro. */
export const textoProdutoQueCabe = (p) => (TEXTO[p] ? `\n\n## PRODUTO QUE CABE NESTA PESSOA (escolha já feita pelo sistema; vale acima da escada de ofertas): ${TEXTO[p]} `
  + 'Exceções: ela pediu preço, link ou um produto pelo nome (atenda ao que ela pediu); já tem reunião marcada; e o convite à palestra gratuita, que vem antes da oferta quando couber.' : '');

const RE_CONTA = /conta gratuita|conta gratis|explorador/;
/** Se a IA vendeu a quem não cabe venda, a oferta sai. `temConta`: não convidar a criar o que ela já tem. Puro. */
export function garantirProdutoQueCabe(resposta, produto, mensagens = [], { temConta = false } = {}) {
  const txt = String(resposta || '');
  if (!['gratis', 'nenhum'].includes(produto) || aceitouProduto(mensagens)) return txt;
  const p = plano(txt);
  if (!RE_VENDA.test(p) || !(/\?/.test(txt) || /https?:/.test(txt))) return txt;
  const i = mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente');
  if (mensagens.slice(i + 1).some((m) => RE_PEDIU.test(plano(m.conteudo)))) return txt;
  const base = semFrases(txt, (f) => /\?\s*$/.test(f) || /https?:/.test(f) || RE_VENDA.test(plano(f)));
  if (produto === 'nenhum') return base || 'Combinado. Quando quiser retomar, é só me chamar aqui.';
  const jaFalou = RE_CONTA.test(plano(base)) || mensagens.some((m) => m.autor_tipo !== 'cliente' && RE_CONTA.test(plano(m.conteudo)));
  if (jaFalou) return base || 'Combinado. Quando a sua reserva crescer, me conta por aqui.';
  return [base, temConta ? 'Enquanto você junta a reserva, dá para acompanhar os leilões da sua região na sua conta gratuita. Quando a situação mudar, me conta por aqui.'
    : 'Enquanto você junta a reserva, dá para acompanhar os leilões da sua região com uma conta gratuita. Quer que eu crie a sua?'].filter(Boolean).join('\n\n');
}

/** Frases que afastam (arena): "não encaixa", "o que pesou mais?" e "faz sentido começar por ele agora?". Puro. */
export function semFrasesQueAfastam(texto) {
  return String(texto || '')
    .replace(/\b(?:ainda |agora |nesse momento |neste momento |ela |se )*n[ãa]o (?:se )?encaixa(?:ria)?\b(?: (?:ainda|agora|(?:n[eo]ss?t?e|no seu) momento|com o que voc[êe] tem|para voc[êe]))*/gi, (m) => `${/\bela\b/i.test(m) ? 'ela ' : ''}fica para um próximo passo`)
    .replace(/(^|[.!?\n]\s*)[^.!?\n]*\bo que (?:mais )?pesou(?: mais)?(?: (?:para|pra) voc[êe])?(?![^?\n]*(?:palestra|aula))[^.!?\n]*\?/gi, '$1O que te deixou em dúvida?')
    .replace(/\bfaz sentido (?:(?:para|pra) voc[êe] )?come[çc]ar por (?:el[ea]|a[íi]|esse|isso)(?: agora)?\?/gi, 'é isso que você procura?')
    .replace(/(^|[.!?]\s+|\n)é isso que você procura\?/g, '$1É isso que você procura?');
}
