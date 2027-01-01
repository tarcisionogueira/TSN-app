/**
 * LINK DE VENDA SÓ DEPOIS DO SIM (24/12, dono): "abaixo de 100 mil deve direcionar para comprar o curso ou a mensalidade do sistema, e
 * nunca mandar diretamente o link, mas perguntar se faz sentido pelos benefícios; respondendo que sim, a IA manda o link. Jogar direto
 * o link na conversa estraga a venda". O texto do prompt pede; esta é a trava. Funções puras; quem chama é o whatsapp-responder.js.
 */
import { semMarcadorVazio } from './_wa-texto.js';
import { soConfirmou } from './_wa-nome.js';

export const RE_LINK_VENDA = /https?:\/\/\S*(?:#\/(?:planos|promo\/)|\/p\/(?:curso|ebook)\/)\S*/i;
const RE_PRODUTO = /\b(?:curso|treinamento|pronto para arrematar|investidor pro|plano|assinatura|mensalidade|e-?book|livro|sistema)\b/i;
const RE_NAO = /\b(?:n[ãa]o|nem|depois|talvez|agora n)\b/i;
const RE_SIM = /^\W*(?:sim|(?:acho|acredito|creio) que (?:sim|faz)|com ctz|uhum|aham|bora|t[áa] bom|certo|j[áa] pensei|quero|claro|faz\b|pode|manda|envia|com certeza|ok|isso|bora|vamos|aceito|tenho interesse|gostei|perfeito|top|show|combinado|👍)/i;
// Pedir para comprar (ou o link da compra) já é o sim. "Quero comprar uma casa" e "manda o link dos imóveis" não são.
const RE_QUER_COMPRAR = /^\W*quero (?:comprar|assinar)\W*$|\b(?:comprar|assinar|contratar|adquirir|pagar|pago|fazer|matricul\w+)\b[^.?!]{0,30}\b(?:curso|treinamento|investidor pro|plano|assinatura|mensalidade|e-?book|livro|sistema)\b|\b(?:como|onde) (?:eu )?(?:fa[çc]o para )?(?:assin|pag)\w+/i;
// "Quero um imóvel barato" (Geovane, 24/12) responde ao que ela procura, não ao produto: não é sim.
const RE_QUER_IMOVEL = /^\W*(?:eu )?(?:quero|tenho interesse)\b(?![^.?!]*\b(?:curso|treinamento|investidor pro|plano|link)\b)[^.?!]{0,40}\b(?:im[óo]ve(?:l|is)|casas?|apartamentos?|apto|ap|terrenos?|lotes?|ch[áa]caras?|s[íi]tios?|galp[ãa]o)\b/i;
const RE_PEDE_LINK = /\blink\b(?![^.?!]{0,25}\b(?:im[óo]ve|casa|apartamento|terreno|palestra|aula|grupo|sala|leil|reuni|agend))/i;

/** Ela disse sim ao produto que apresentamos, ou pediu ela mesma para comprar? `mensagens` em ordem. */
export function aceitouProduto(mensagens = []) {
  const i = mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente');
  const nossa = String(mensagens[i]?.conteudo || '');
  const dela = mensagens.slice(i + 1).map((m) => String(m.conteudo || '').trim()).filter(Boolean);
  if (dela.some((t) => !/\bn[ãa]o (?:quero|tenho interesse|vou)\b/i.test(t) && (RE_QUER_COMPRAR.test(t) || RE_PEDE_LINK.test(t)))) return true;
  return /\?/.test(nossa) && RE_PRODUTO.test(nossa) && dela.some((t) => (soConfirmou(t) || RE_SIM.test(t)) && !RE_NAO.test(t) && !RE_QUER_IMOVEL.test(t));
}

const PERGUNTA = {
  curso: 'O treinamento Pronto para Arrematar em 7 Dias ensina, em aulas curtas, a escolher o imóvel, ler edital e matrícula e calcular o lance antes de arriscar o seu dinheiro. Faz sentido para você?',
  investidor_pro: 'Com o Investidor Pro você encontra os imóveis de leilão num lugar só e gera o relatório que mostra a viabilidade de cada um antes do lance. Faz sentido para você ter isso?',
  ebook: 'Faz sentido para você começar por esse livro?',
};
const tipoDoLink = (t) => (/\/p\/curso\//i.test(t) ? 'curso' : /\/p\/ebook\//i.test(t) ? 'ebook' : 'investidor_pro');
export const perguntaDoProduto = (tipo = 'curso') => PERGUNTA[tipo] || PERGUNTA.curso;

/** Já apresentamos curso, Investidor Pro ou livro nesta conversa? */
export const jaOfereceuProduto = (mensagens = []) => mensagens.some((m) => m.autor_tipo !== 'cliente' && RE_PRODUTO.test(String(m.conteudo || '')));

// Só entrega sozinho quando a nossa pergunta era o convite para comprar. "Já fez algum curso?" + "Sim" não é compra.
const RE_CONVITE_COMPRA = /faz sentido|(?:^|\? )\W*[ée] isso que voc[êe] procura|garantir|\blink\b|quer (?:come[çc]ar|conhecer|assinar|entrar)/i;
const RE_OUTRO_CAMINHO = /\[\[(?:ESCALAR|COMPRAR_OU_EQUIPE|BUG|ENCERRAR)|\/agendar|especialista|lan[çc]amento/i;

// Primeiro mês por R$ 1 (01/01/2027): quem recebeu essa oferta tem de receber o link DELA; o do plano cobraria o preço cheio.
const RE_LINK_ENTRADA = /https?:\/\/\S*#\/promo\/\S+/i;
const RE_LINK_PRO = /https?:\/\/\S*utm_content=plano_pro\S*/i;
/**
 * PROMOÇÃO SÓ PARA QUEM PERGUNTA (01/01/2027, dono): o R$ 1 é divulgado à parte, nas redes, e não convive com a aula nem com o curso. Sem a
 * pessoa falar dela (ou ter recebido a nossa mensagem dela), a linha sai do catálogo e a IA nem sabe que existe. Puro.
 */
const RE_PROMO_R1 = /anivers[áa]rio|R\$\s?1(?:,00)?(?![\d.,]*\d)|\b(?:1|um) real\b|\bpromo\S*.{0,40}\b(?:instagram|insta|facebook|redes?|post|stor(?:y|ies))\b|\b(?:instagram|insta|facebook|redes?|post|stor(?:y|ies))\b.{0,40}\bpromo/i;
export function semPromoNaoPedida(catalogo = '', mensagens = []) {
  const falou = mensagens.some((m) => (m.autor_tipo === 'cliente' ? RE_PROMO_R1.test(String(m.conteudo || ''))
    : /R\$\s?1(?:,00)?(?![\d.,]*\d)/.test(String(m.conteudo || '')) && /primeiro m[êe]s/i.test(String(m.conteudo || ''))));
  return falou ? catalogo : String(catalogo || '').split('\n').filter((l) => !l.startsWith('- INVESTIDOR PRO, PRIMEIRO MÊS POR')).join('\n');
}
/** O link do primeiro mês, se ele está no catálogo, nós o oferecemos nesta conversa e ela não é ex-assinante nem quer o anual. Puro. */
export function linkDaEntrada(mensagens = [], catalogo = '') {
  const link = String(catalogo).match(RE_LINK_ENTRADA)?.[0];
  if (!link || !mensagens.some((m) => m.autor_tipo !== 'cliente' && /R\$\s?1(?:,00)?(?![\d.,]*\d)/.test(String(m.conteudo || '')) && /primeiro m[êe]s/i.test(String(m.conteudo || '')))) return null;
  const dela = mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => String(m.conteudo || '')).join(' \n ');
  return /\bj[áa] (?:fui|sou|era|assinei|paguei|tive)\b|\bex[- ]?assinante|\banual\b/i.test(dela) ? null : link;
}

/**
 * "E SE EU ESQUECER DE CANCELAR?" (01/01/2027, texto aprovado pelo dono): na oferta do primeiro mês a resposta é fixa, porque a IA
 * desviava do que a pessoa perguntou (será cobrada, sim). Só quando é a única coisa que ela disse; com outro assunto junto, a IA responde. Puro.
 */
export function respostaEsqueceuCancelar(resposta, mensagens = [], catalogo = '') {
  if (!resposta || !linkDaEntrada(mensagens, catalogo)) return resposta;
  const cheio = String(catalogo).match(/hoje e (R\$\s?[\d.,]*\d) por mês/)?.[1];
  const dela = mensagens.slice(mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente') + 1).map((m) => String(m.conteudo || '').trim()).filter(Boolean);
  const frases = dela.join('\n').split(/(?<=[.!?\n])\s*/).map((f) => f.trim()).filter((f) => /\p{L}/u.test(f) && !/^(?:oi|ol[áa]|bom dia|boa (?:tarde|noite)|entendi|legal|ok|certo|hum+)\W*$/i.test(f));
  const pergunta = (f) => f.length <= 120 && /\b(?:esque[çc]\w*|(?:se|caso) (?:eu )?n[ãa]o (?:cancel\w+|lembr\w+))/i.test(f) && /cancel|cobr|renov|lembr/i.test(f);
  if (!cheio || frases.length !== 1 || !pergunta(frases[0])) return resposta;
  return `Se você esquecer, a partir do segundo mês são cobrados ${cheio} no mesmo cartão. Para isso não te pegar de surpresa, um e-mail avisa 3 dias antes, e você cancela quando quiser, sem multa.`;
}

/**
 * O SIM QUE FICAVA SEM LINK (24/12, ensaio): "Faz sentido?" · "Faz sim" · e a IA perguntava de novo "posso te mandar o link?". Quem já
 * disse sim recebe o link agora. Só com sim curto, sem dúvida junto, e quando dá para saber QUAL produto ela aceitou.
 */
export function entregarLinkVenda(resposta, mensagens = [], catalogo = '') {
  const txt = String(resposta || '');
  if (!txt || RE_LINK_VENDA.test(txt) || RE_OUTRO_CAMINHO.test(txt) || !aceitouProduto(mensagens)) return txt;
  const i = mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente');
  const nossa = String(mensagens[i]?.conteudo || '');
  const dela = mensagens.slice(i + 1).map((m) => String(m.conteudo || '').trim()).filter(Boolean).join(' ');
  const pergunta = nossa.split(/(?<=[.!?\n])\s*/).filter((f) => /\?\s*$/.test(f)).join(' ');
  // "Revender. Pode mandar o link" (ensaio, 01/01/2027): pediu o link com todas as letras, vale qualquer que tenha sido a nossa pergunta.
  const pediu = RE_PEDE_LINK.test(dela) && !/\bn[ãa]o\b/i.test(dela) && dela.split(/(?<=[.!?])\s*/).every((f) => !/\?\s*$/.test(f) || RE_PEDE_LINK.test(f));
  if (dela.length > 60 || (!pediu && (dela.includes('?') || !RE_CONVITE_COMPRA.test(pergunta) || /\bou\b/i.test(pergunta)))) return txt;
  const doCurso = /\b(?:curso|treinamento|pronto para arrematar)\b/i.test(nossa), doPro = /\binvestidor pro\b/i.test(nossa);
  if (pediu && doCurso && doPro) return txt;
  const entrada = doPro && !doCurso ? linkDaEntrada(mensagens, catalogo) : null;
  const re = doCurso ? /https?:\/\/\S*\/p\/curso\/\S+/i : doPro ? RE_LINK_PRO : null;
  const link = entrada || (re && String(catalogo).match(re)?.[0]);
  if (!link) return txt;
  const sem = semMarcadorVazio(txt.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !/\?\s*$/.test(f)).join(' ')).join('\n')).replace(/\n{3,}/g, '\n\n').trim();
  const cheio = entrada && String(catalogo).match(/hoje e (R\$\s?[\d.,]*\d) por mês/)?.[1];
  if (cheio) return `${sem || 'Que bom!'}\n\nÉ só abrir este link e cadastrar o cartão. São R$ 1 no primeiro mês e ${cheio} por mês a partir do segundo:\n${link}`;
  return `${sem || 'Que bom!'}\n\nÉ só abrir este link e escolher a forma de pagamento:\n${link}`;
}

const LIBERA = 'O acesso é liberado automaticamente assim que o pagamento for compensado.';
export const PEDE_COMPROVANTE = `Depois de pagar, me manda aqui o print do comprovante para eu registrar a sua compra. ${LIBERA}`;
/** Link de pagamento vai com o pedido do print (24/12, dono: só registro; quem libera é a compensação). Pede uma vez por conversa. Puro. */
export function pedirComprovante(resposta, mensagens = []) {
  const txt = String(resposta || '');
  if (!RE_LINK_VENDA.test(txt)) return txt;
  // A IA já pediu o print com as palavras dela: falta só dizer o que libera o acesso.
  if (/comprovante/i.test(txt)) return /compensa/i.test(txt) ? txt : `${txt.trim()}\n\n${LIBERA}`;
  if (mensagens.some((m) => m.autor_tipo !== 'cliente' && /comprovante/i.test(String(m.conteudo || '')))) return txt;
  // Pergunta solta depois do link ("o que achou de dar esse passo?") disputa com a compra: sai.
  const linhas = txt.split('\n'); const i = linhas.findLastIndex((l) => RE_LINK_VENDA.test(l));
  const fim = linhas.slice(i + 1).map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !/\?\s*$/.test(f)).join(' '));
  return `${[...linhas.slice(0, i + 1), ...fim].join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n\n${PEDE_COMPROVANTE}`;
}

export const PERGUNTA_PAGAMENTO = 'Você prefere pagar à vista ou parcelado no cartão?';
/** Perguntou o preço e o link foi junto: fecha com UMA pergunta (30/12, dono). Sem pergunta de preço, o link fica sem ela. Puro. */
export function perguntaNoFimDoPreco(resposta, mensagens = []) {
  const txt = String(resposta || '').trim();
  const dela = mensagens.slice(mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente') + 1).map((m) => String(m.conteudo || '')).join(' ');
  if (!RE_LINK_VENDA.test(txt) || !/R\$/.test(txt) || /\?(?:\s|$)/.test(txt)) return txt;
  if (!/quanto (?:custa|[ée]|fica|sai|t[áa])|qual (?:o|[ée] o) (?:pre[çc]o|valor)|\bpre[çc]o\b|\bvalor\b/i.test(dela) || /[àa] vista|parcel|\bpix\b|cart[ãa]o|\d+\s*x\b/i.test(dela)) return txt;
  return `${txt}\n\n${PERGUNTA_PAGAMENTO}`;
}

/**
 * LINK ABERTO DO CURSO (30/12, dono): o Fred pode recomendar o curso e já passar o link, sem esperar o sim. Uma vez por conversa, e nunca
 * a quem acabou de recusar ou está com medo de golpe. Investidor Pro e e-book seguem com o link depois do sim. Puro.
 */
export function linkAbertoDoCurso(resposta, mensagens = []) {
  const link = String(resposta || '').match(RE_LINK_VENDA)?.[0] || '';
  if (tipoDoLink(link) !== 'curso' || !/\b(?:curso|treinamento|pronto para arrematar)\b/i.test(String(resposta).replace(/https?:\S+/g, ''))) return false;
  if (mensagens.some((m) => m.autor_tipo !== 'cliente' && /\/p\/curso\//i.test(String(m.conteudo || '')))) return false;
  const dela = mensagens.slice(mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente') + 1).map((m) => String(m.conteudo || '')).join(' ');
  return !/\bn[ãa]o (?:quero|tenho interesse|vou|preciso)\b|\bagora n[ãa]o\b|\bsem interesse\b|\bgolpe|fraude|confi[áa]ve|\bmentira\b|enganad/i.test(dela);
}

/** Ela contou que participou da palestra (depois da abertura da oferta)? "Não participei" e "quero participar" não contam. Puro. */
export function dissePresente(falas = []) {
  return falas.some((f) => String(f || '').split(/(?<=[.!?\n])\s*/).some((x) => /\b(?:assisti|participei|estava na (?:palestra|aula|sala)|estive na|vi a (?:palestra|aula)|sa[íi] da (?:palestra|aula))\b/i.test(x)
    && !/\bn[ãa]o\b|\bnem\b|\bdezembro\b/i.test(x)));
}

/**
 * LINK DO R$ 1 = TEXTO FIXO (01/01/2027, dono): no ensaio a IA mandava o link dizendo só R$ 1 e ainda perguntava "faz sentido?". Na hora de
 * pagar os dois valores vão juntos. Se ela trouxe outra pergunta junto, a resposta da IA fica e ganha os valores que faltarem. Puro.
 */
export function textoDoLinkR1(resposta, mensagens = [], catalogo = '') {
  const txt = String(resposta || '');
  const link = txt.match(RE_LINK_ENTRADA)?.[0];
  const cheio = String(catalogo).match(/hoje e (R\$\s?[\d.,]*\d) por mês/)?.[1];
  if (!link || !cheio) return txt;
  const valores = `São R$ 1 no primeiro mês e ${cheio} por mês a partir do segundo`;
  const i = mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente');
  const dela = mensagens.slice(i + 1).map((m) => String(m.conteudo || '')).join('\n');
  if (dela.split(/(?<=[.!?\n])\s*/).some((f) => /\?\s*$/.test(f) && !RE_PEDE_LINK.test(f))) return txt.includes(cheio) ? txt : `${txt.trim()}\n\n${valores}.`;
  const jaPediu = mensagens.slice(0, i + 1).some((m) => m.autor_tipo !== 'cliente' && /comprovante/i.test(String(m.conteudo || '')));
  return `É só abrir este link e cadastrar o cartão. ${valores}:\n${link}${jaPediu ? '' : `\n\n${PEDE_COMPROVANTE}`}`;
}

/** Tira o link de venda que ela ainda não aceitou receber e deixa, no lugar, a pergunta do benefício. Com o sim, garante que ele vá. */
export function segurarLinkVenda(resposta, mensagens = [], catalogo = '') {
  let txt = String(resposta || '').replace(/\b(link|p[áa]gina) do cat[áa]logo\b/gi, '$1');   // "catálogo" é nome interno
  const entrada = RE_LINK_PRO.test(txt) ? linkDaEntrada(mensagens, catalogo) : null;
  if (entrada) txt = txt.replace(RE_LINK_PRO, () => entrada);
  const link = txt.match(RE_LINK_VENDA)?.[0];
  if (!link || aceitouProduto(mensagens)) return textoDoLinkR1(perguntaNoFimDoPreco(pedirComprovante(entregarLinkVenda(txt, mensagens, catalogo), mensagens), mensagens), mensagens, catalogo);
  // Recomendação, não cobrança: o link vai com uma pergunta e sem o pedido de comprovante (esse vem com o sim).
  if (linkAbertoDoCurso(txt, mensagens)) return /\?(?:\s|$)/.test(txt) ? txt : `${txt.trim()}\n\nFaz sentido para você?`;
  const aponta = (f) => RE_LINK_VENDA.test(f) || /\b(?:link|clique|clica|clicar|por aqui|aqui embaixo|abaixo|acess[ae]|garant[ae]\w*)\b/i.test(f) || /:\s*$/.test(f)
    // Sem o link, a frase de pagamento fica solta (26/12): "Então vamos nele. Depois de pagar, me manda o print".
    || /comprovante|depois de pagar|ap[óo]s o pagamento|compensad[oa]|vamos n(?:el[ea]|ess[ea])\b/i.test(f);
  const limpo = txt.split('\n').map((l) => l.split(/(?<=[.!?:])\s+/).filter((f) => !aponta(f)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  // Só vale a pergunta que já é sobre o produto; outra qualquer sairia junto e viraria interrogatório.
  if (limpo.split(/(?<=[.!?\n])\s*/).some((f) => /\?\s*$/.test(f) && /faz sentido|combina|te ajud|para voc[êe]|isso que voc[êe] procura/i.test(f)) && RE_PRODUTO.test(limpo)) return limpo;
  const sem = semMarcadorVazio(limpo.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !/\?\s*$/.test(f)).join(' ')).join('\n')).replace(/\n{3,}/g, '\n\n').trim();
  // Já mandamos o link antes (depois do sim): perguntar "faz sentido?" outra vez, até a quem mandou o comprovante, é voltar atrás na venda.
  if (sem && mensagens.some((m) => m.autor_tipo !== 'cliente' && RE_LINK_VENDA.test(String(m.conteudo || '')))) return sem;
  const tipo = tipoDoLink(link);
  return RE_PRODUTO.test(sem) && sem.length > 90 ? `${sem}\n\nFaz sentido para você?` : `${sem}\n\n${perguntaDoProduto(tipo)}`.trim();
}

/**
 * OFERTA ESPECIAL NA PALESTRA (30/12, dono): o curso foi recomendado com o link aberto e há palestra marcada → a frase vai junto, uma vez por
 * conversa. No ensaio a IA esquecia. Sem palestra por vir, ou se ela já ouviu falar dela, nada muda. Puro.
 */
export function avisarOfertaDaPalestra(resposta, mensagens = [], grupo = null, agora = Date.now()) {
  const txt = String(resposta || '').trim(), quando = Date.parse(grupo?.data || '');
  if (!(quando > agora) || tipoDoLink(txt.match(RE_LINK_VENDA)?.[0] || '') !== 'curso' || /palestra/i.test(txt)) return txt;
  if (mensagens.some((m) => /\bpalestra\b|aula gratuita/i.test(String(m.conteudo || '')))) return txt;
  const f = (o) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', ...o }).format(new Date(quando));
  const min = f({ minute: '2-digit' }).padStart(2, '0');
  const dela = mensagens.slice(mensagens.findLastIndex((m) => m.autor_tipo !== 'cliente') + 1).map((m) => String(m.conteudo || '')).join(' ');
  const pediu = aceitouProduto(mensagens) || /quanto|pre[çc]o|\bvalor|\blink\b|compr[ao]|pag(?:ar|o|amento)|boleto|\bpix\b|cart[ãa]o/i.test(dela);
  const convite = `Também teremos uma palestra online e gratuita: ${f({ weekday: 'long' }).replace('-feira', '')}, ${f({ day: '2-digit', month: '2-digit' })}, às ${Number(f({ hour: '2-digit', hourCycle: 'h23' }).replace(/\D/g, ''))}h${min === '00' ? '' : min}. Nela será feita uma oferta especial para quem participar.`;
  // Recomendação nossa, sem ela pedir preço nem link (30/12, dono): primeiro a palestra; o link do preço normal fica para quem não quiser ir.
  if (!pediu) {
    const corpo = txt.split('\n').map((l) => l.split(/(?<=[.!?:])\s+/).filter((f) => !/https?:|\?\s*$|\blink\b|abaixo|por aqui|:\s*$/i.test(f)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    return `${corpo}\n\n${convite}\n\nQuer que eu te mande o convite?`.trim();
  }
  const aviso = `${convite} Se quiser ir, me avisa que eu mando o convite.`;
  const ps = txt.split(/\n{2,}/), i = ps.findLastIndex((p) => /\?\s*$/.test(p));
  if (i < 0) return `${txt}\n\n${aviso}`;
  const [pergunta] = ps.splice(i, 1);
  return [...ps, aviso, pergunta].join('\n\n');
}

/** Bloco do prompt para quem não é pagante. */
export function textoVendaComPergunta() {
  return '\n\n## CURSO OU INVESTIDOR PRO, E QUANDO MANDAR O LINK (dono, 24/12 e 30/12; vale acima de qualquer outra regra sobre link de compra): '
    + 'RECOMENDAR O CURSO COM O LINK ABERTO (dono, 30/12): entendido o que a pessoa quer, e se o caminho dela é aprender, recomende você mesmo o treinamento Pronto para Arrematar em 7 Dias, sem esperar ela pedir: em 2 ou 3 frases, o ganho ligado ao que ela contou. Com palestra por vir no bloco EVENTOS que ela ainda não recusou, convide para a palestra em vez de mandar o link; sem palestra marcada, ou se ela não quer ou não pode ir, passe o link do CATÁLOGO na mesma mensagem e termine com UMA pergunta. O preço, só se ela perguntou. Uma vez só: link já enviado não se repete sem ela pedir. NÃO vale para quem recusou, está com medo de golpe, tem o perfil da Assessoria, tem reunião marcada ou para quem o bloco PRODUTO QUE CABE diz que nenhuma venda cabe. '
    + 'OFERTA ESPECIAL NA PALESTRA (dono, 30/12): só se o bloco EVENTOS traz uma palestra que ainda vai acontecer, diga também, em uma frase, o dia e a hora dela e que lá será feita uma oferta especial para quem participar. Não diga valor, desconto, percentual nem o que é: se ela perguntar, a oferta é apresentada na própria palestra. A REGRA É PARTICIPAR: a oferta é só de quem participa da palestra e vale por 48 horas depois dela. NÃO QUER, NÃO TEM TEMPO OU NÃO TEM INTERESSE em participar: respeite e venda pelo preço normal do CATÁLOGO, sem os bônus; não prometa a oferta a ela. SÓ NÃO PODE NESTE DIA: diga que a palestra é semanal e que ela pode participar de uma próxima (sem inventar data). PERGUNTOU SE ESPERA OU COMPRA AGORA: seja franco, a oferta é só para quem participa, então vale participar antes de decidir; quem preferir começar já compra pelo preço normal. Sem palestra no bloco EVENTOS, não fale de oferta especial. '
    + 'QUEM PARTICIPOU: só quando a linha do curso no CATÁLOGO traz BÔNUS DA OFERTA. Aí diga o preço da oferta, os bônus e até quando vale, com o link do CATÁLOGO. Se a linha não traz, a oferta não vale para esta pessoa: preço normal, sem desconto e sem valor negociado. '
    + 'MENOS DE R$ 100 MIL de reserva: o caminho é o CURSO (quer aprender, tem medo de errar, nunca arrematou) ou a mensalidade do sistema, o INVESTIDOR PRO (já sabe o básico e quer procurar e analisar sozinha, ou achou o curso caro). Não ofereça a Assessoria. '
    // 29/12 (dono): a aula gratuita também é para quem tem menos de R$ 100 mil; o convite vem antes da oferta.
    + 'PALESTRA ANTES DA OFERTA: se o bloco EVENTOS traz uma palestra gratuita que ainda vai acontecer e esta pessoa não foi convidada, não recusou nem assistiu, convide primeiro (blocos GRUPO e INSCRIÇÃO), contando da oferta especial para quem participar. O Investidor Pro fica para depois. Não vale para quem veio pela campanha da Assessoria nem para quem já pediu preço, link ou como comprar: a essa, responda e venda. Já foi convidada, recusou ou não há palestra marcada: siga com a oferta, sem repetir o convite. '
    + 'COMO OFERECER O INVESTIDOR PRO (e o e-book), para qualquer reserva: 1) em 2 ou 3 frases, diga o que ela ganha com o produto, ligado ao que ela contou, e termine perguntando se faz sentido para ela. NESSA MENSAGEM NÃO VAI LINK, nem a frase "segue o link", e o preço só se ela perguntou. Marque [[OFERTA: produto]]. '
    + '2) SÓ quando ela responder que SIM (ou pedir para comprar ou o link), mande o link do CATÁLOGO exatamente como está, com 1 frase do que fazer lá, e peça o print do comprovante depois do pagamento. '
    + 'O COMPROVANTE É SÓ REGISTRO: disse que pagou e não mandou o print, agradeça e peça; mandou, agradeça e diga que ficou registrado. Quem libera o acesso é a compensação do pagamento, automaticamente: NUNCA diga que a compra foi confirmada nem que o acesso foi liberado por causa do print ou porque ela disse que pagou, e não prometa prazo. '
    + 'Perguntou preço, garantia ou como funciona: responda e pergunte de novo, em outras palavras, se faz sentido; pergunta não é sim. Hesitou: entenda o motivo com uma pergunta leve, sem link. '
    + 'O FOCO É A COMPRA DIRETA: não ofereça a conversa com o especialista junto com o produto nem no lugar dele. INTERESSOU E NÃO FECHOU (gostou mas disse "vou pensar", continua em dúvida depois da sua resposta, ou já recebeu o link e não comprou): entenda o que pesou, responda a isso UMA vez e, se foi o preço do curso, apresente o Investidor Pro. Não ofereça reunião para salvar a venda (dono, 27/12; se ela mesma pedir, veja ÚLTIMO CASO no bloco da reunião) e não insista. Disse que não tem interesse: agradeça e pare.';
}
