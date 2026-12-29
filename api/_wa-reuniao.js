/**
 * REUNIÃO NO LUGAR DO REPASSE (24/12, dono, caso Sidney): "a IA não deve direcionar o chamado de WhatsApp para o humano, independente de
 * ser eu ou qualquer pessoa da equipe. Ela deve triar o potencial da pessoa para agendar a reunião com o especialista". Sidney, corretor,
 * só queria entender o negócio e ouviu "já passei o seu contato para a equipe". Quem não é cliente pagante nunca é repassado: tem
 * potencial → pergunta do especialista → e-mail → link da agenda (é ela quem marca); não tem → a IA resolve pela plataforma.
 * 27/12 (dono): a reunião é SÓ para quem tem o perfil (api/_wa-qualificacao.js), sem exceção para profissional, consórcio, crítica ou não fechou.
 * Só vai à equipe o que reunião não resolve: falha do sistema, conta/pagamento, reunião já marcada e cliente pagante.
 * Funções puras; quem chama é o whatsapp-responder.js.
 */
import { semMarcadorVazio } from './_wa-texto.js';
import { perguntaDoProduto } from './_wa-venda.js';
import { decidirReuniao, ehProfissional, textoSemReuniao } from './_wa-qualificacao.js';

const PAGANTES = new Set(['top2', 'top2_anual', 'assessorado', 'assessorado_anual', 'clube', 'clube_anual', 'combo', 'combo_anual', 'veiculos', 'veiculos_anual']);
const RE_CONTA = /\b(paguei|cobran[çc]a|cobrad[oa]|cobraram|reembolso|estorno|boleto|nota fiscal|minha (conta|senha|assinatura)|(esqueci|trocar|recuperar) a? ?senha|cancelar (o |a |meu |minha )?(plano|assinatura|compra|curso)|n[ãa]o (consigo|consegui) (entrar|acessar|logar|pagar)|excluir meus dados|lgpd|procon)\b/i;
const RE_EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const RE_ESPECIALISTA = /especialista[^?]{0,160}\?|(marcar|agendar|falar|conversa|reuni[ãa]o)[^?]{0,160}especialista[^?]{0,80}\?/i;

/** O que uma reunião de venda não resolve: segue para a equipe. */
export function escaladaCabe({ out = {}, perfil = null, falas = [], reuniao = null, arremates = [] } = {}) {
  return !!(out.bug || out.falhaIa || reuniao || arremates.length || PAGANTES.has(perfil?.role) || falas.some((f) => RE_CONTA.test(String(f || ''))));
}

// "Passo para um especialista da equipe", "acionei a equipe técnica": promessa de repasse escrita SEM o marcador (ensaio de 24/12).
const RE_DISSE_REPASSE = /\b(?:pass(?:o|ei|ar|arei|amos)|encaminh\w+|repass\w+|acion\w+|avis(?:o|ei|ar|arei)|transfer\w+|transfir\w+)\b(?:(?!\blink\b|e-?mail)[^.?!\n]){0,60}\b(?:equipe|atendentes?|especialistas?|suporte|humano|pessoal)\b/i;
export const disseRepasse = (texto) => RE_DISSE_REPASSE.test(String(texto || ''));

/**
 * O que fazer com a resposta: 'nada', 'escalar' (disse que acionou a equipe num caso que é mesmo dela, mas esqueceu o marcador: sem
 * isto ninguém seria avisado) ou 'reuniao' (repassou, ou disse que repassa, quem deve ir para a reunião).
 */
export function destinoDoRepasse({ out = {}, perfil = null, falas = [], reuniao = null, arremates = [] } = {}) {
  const disse = disseRepasse(out.resposta);
  if (!out.escalar && !disse) return 'nada';
  if (!escaladaCabe({ out, perfil, falas, reuniao, arremates })) return 'reuniao';
  if (out.escalar) return 'nada';
  return PAGANTES.has(perfil?.role) || falas.some((f) => RE_CONTA.test(String(f || ''))) ? 'escalar' : 'nada';
}

/** O passo que falta até a reunião, em texto pronto (a rede de segurança quando a IA insiste no repasse). `mensagens` em ordem. */
export function proximoDaReuniao(mensagens = [], { link, qualif = null } = {}) {
  const nossas = mensagens.filter((m) => m.autor_tipo !== 'cliente').map((m) => String(m.conteudo || ''));
  const q = qualif || decidirReuniao();
  if (!q.apta) return textoSemReuniao(q, nossas).texto;
  if (!nossas.some((t) => RE_ESPECIALISTA.test(t))) return 'O melhor caminho é uma conversa por vídeo com um dos nossos especialistas: ele entende o seu caso e te mostra como funciona na prática. Quer falar com um dos nossos especialistas?';
  const temEmail = mensagens.some((m) => m.autor_tipo === 'cliente' && RE_EMAIL.test(String(m.conteudo || ''))) || nossas.some((t) => /(passa|manda|envia|informa|diz)[^.?!]{0,30}e-?mail/i.test(t));
  if (!temEmail) return 'Me passa o seu e-mail para eu liberar o link do agendamento?';
  return `Por este link você escolhe o dia e a hora da conversa com o especialista, por vídeo, com até 1 hora:\n${link}`;
}

const RE_QUER_PESSOA = /\b(?:falar|conversar|atendid\w+)\b[^.?!]{0,30}\b(?:atendente|pessoa|humano|algu[ée]m|consultor\w*|tarc[íi]sio|equipe)\b|\b(?:atendente|humano)\b/i;

/**
 * Quem insiste numa pessoa recebe o próximo passo de verdade (o dado que falta, o produto ou, com perfil, a reunião), não "o que você precisa?"
 * de novo. O profissional do ramo vai ao Investidor Pro (27/12, dono: corretor não vai mais para a reunião).
 */
export function garantirConviteReuniao(resposta, mensagens = [], { qualif = null } = {}) {
  const txt = String(resposta || '');
  if (!txt.trim() || RE_ESPECIALISTA.test(txt)) return txt;
  if (mensagens.some((m) => m.autor_tipo !== 'cliente' && RE_ESPECIALISTA.test(String(m.conteudo || '')))) return txt;
  const dela = mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => String(m.conteudo || ''));
  if (dela.some((f) => RE_CONTA.test(f))) return txt;
  if (dela.filter((f) => RE_QUER_PESSOA.test(f)).length >= 2 && RE_QUER_PESSOA.test(dela.at(-1))) return proximoDaReuniao(mensagens, { qualif });
  if (!ehProfissional(dela) || /\?/.test(dela.at(-1) || '')) return txt;
  if (/investidor pro[^]*faz sentido[^?]*\?\s*$/i.test(txt) || mensagens.some((m) => m.autor_tipo !== 'cliente' && /investidor pro[^]*\?/i.test(String(m.conteudo || '')))) return txt;
  const sem = semMarcadorVazio(txt.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !/\?\s*$/.test(f)).join(' ')).join('\n')).replace(/\n{3,}/g, '\n\n').trim();
  return (/investidor pro/i.test(sem) ? `${sem}\n\nFaz sentido para o seu trabalho?` : `${sem}\n\n${perguntaDoProduto('investidor_pro')}`).trim();
}

export const INSTRUCAO_REUNIAO = 'sua resposta passou a pessoa para a equipe. Isso NÃO existe para quem ainda não é cliente: ninguém vai chamar. Reescreva sem [[ESCALAR]], sem dizer que passou o contato, o caso ou o pedido, e sem prometer que alguém vai chamar. Siga o bloco REUNIÃO COM O ESPECIALISTA: se ela tem o perfil completo, dê o próximo passo da reunião; se falta um dado do perfil, pergunte só ele; se não tem o perfil, siga para o curso ou o Investidor Pro, sem citar reunião';

/** 29/12 (dono): quem JÁ arrematou e está com problema (posse, ocupação, ameaça, registro) é caso para a Assessoria: vai à agenda. */
export function textoArremateComProblema(link, comAgenda = false) {
  return '\n\n## JÁ ARREMATOU E ESTÁ COM PROBLEMA (siga; vale ACIMA de todos os outros blocos e diretrizes, inclusive AGENDA DA REUNIÃO, REUNIÃO COM O ESPECIALISTA, CAMPANHA, EVENTO, CURSO e DOSSIÊ): esta pessoa contou que já arrematou e está com um problema no arremate. Ela PODE marcar a reunião com o especialista: aqui NÃO vale a exigência de R$ 100 mil, de objetivo nem de querer comprar. '
    + 'NÃO pergunte a reserva, NÃO ofereça curso, Investidor Pro, palestra nem imóveis, e não diga que faltou curso ou que ela errou. '
    + '1) Acolha em uma frase, com o que ela contou. Se ela falou em ameaça ou violência, diga também para não ir ao imóvel sozinha, registrar um boletim de ocorrência e, em perigo na hora, ligar 190. '
    + '2) Se ainda não souber, faça UMA pergunta só: em que cidade fica o imóvel e se o leilão foi judicial ou de banco. Já contou o suficiente ou já respondeu: não pergunte mais. '
    + `3) Diga que é um caso para o especialista avaliar por vídeo e ${comAgenda ? 'inclua [[AGENDA: oferecer]], sem escrever horários' : `pergunte se quer falar com ele; com o sim, peça o e-mail e mande o link ${link}`}. `
    + 'Não dê orientação jurídica (como desocupar, prazo, ação, valor), não prometa resultado nem prazo e não diga que a equipe vai chamar. Nunca diga que há prazo correndo nem mande procurar outro advogado. Se ela perguntar o preço: diga que depende do que o especialista encontrar no caso, que ele explica na conversa, e siga para o passo 3 na mesma mensagem; não cite o preço da Assessoria do catálogo, que é para arrematar com a equipe.';
}

const RE_FORA_DO_ARREMATE = /\b(?:aprender|curso|treinamento|investidor pro|palestra|reserva)\b|prazos? (?:est[áa] |est[ãa]o )?correndo|\b(?:procur|busc|contrat|pede|precisa)\w*\b[^.?!]{0,20}\badvogad/i;
/**
 * Trava do arremate com problema (29/12: no ensaio, quem perguntou o preço ouviu "há prazo correndo", "quer aprender?" e nenhuma reunião).
 * Tira a frase de venda ou de alarme e, depois que ela respondeu à nossa pergunta da cidade, oferece os horários uma vez. Puro.
 */
export function garantirAgendaDoArremate(out, mensagens = [], { qualif = null, comAgenda = false } = {}) {
  if (!qualif?.arremateProblema || !out?.resposta || out.escalar || out.bug || out.encerrar || out.agenda) return out;
  const nossas = mensagens.filter((m) => m.autor_tipo !== 'cliente').map((m) => String(m.conteudo || ''));
  const limpo = out.resposta.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !RE_FORA_DO_ARREMATE.test(f)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const jaOfereceu = nossas.some((t) => RE_ESPECIALISTA.test(t) || /\bhor[áa]rios?\b/i.test(t));
  const respondeu = nossas.some((t) => /cidade[^?]*\?/i.test(t));
  if (jaOfereceu || !respondeu) return { ...out, resposta: limpo || 'Sinto muito que você esteja passando por isso. Em que cidade fica o imóvel?' };
  const base = limpo.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !/\?\s*$/.test(f)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const convite = 'É um caso para o nosso especialista avaliar com você por vídeo: ele entende a situação e explica o caminho e os valores.';
  return { ...out, oferta: null, resposta: [base, /especialista/i.test(base) ? '' : convite, comAgenda ? '' : 'Quer falar com um dos nossos especialistas?'].filter(Boolean).join('\n\n'), ...(comAgenda ? { agenda: { acao: 'oferecer', pref: '' } } : {}) };
}

/** Bloco do prompt, para quem não é pagante. `comAgenda` = a reunião é marcada na conversa, sem link. */
export function textoReuniaoEspecialista(link, comAgenda = false) {
  return '\n\n## REUNIÃO COM O ESPECIALISTA (siga; vale acima de qualquer regra que fale em passar para a equipe, atendente ou [[ESCALAR]]): você NÃO passa a conversa para ninguém da equipe, nem para o Tarcísio, mesmo que a pessoa peça ou insista. NUNCA diga que passou o contato, o caso ou o pedido, nem que alguém vai chamar. O seu trabalho é entender a pessoa e levar cada uma ao caminho certo. '
    + 'TEM PERFIL PARA A REUNIÃO (dono, 27/12; as QUATRO): disse a cidade ou região, disse o objetivo (morar ou investir), quer que a nossa equipe faça por ela e tem R$ 100 mil ou mais DISPONÍVEIS hoje. Imóvel ou outro bem que ela ainda vai vender não conta como reserva; carta de consórcio também não. Faltou uma: pergunte só ela, sem falar em reunião nem em horário. '
    + 'NÃO TEM O PERFIL (menos de R$ 100 mil, quer aprender a fazer, só curiosidade): NÃO convide nem cite reunião; o caminho é o curso e, se achar caro, o Investidor Pro (bloco CURSO OU INVESTIDOR PRO). Não gostou da palestra, perguntou de consórcio, ficou em dúvida ou não fechou a compra: a regra é a mesma, isso não dá reunião. '
    + 'ÚLTIMO CASO (dono, 28/12), a única exceção: ela quer aprender a fazer, mas já disse a cidade, o objetivo e que tem R$ 100 mil ou mais disponíveis hoje; você já apresentou o curso E o Investidor Pro, ela não fechou e ELA MESMA pediu para falar com um especialista. Aí siga os passos da reunião. Nunca ofereça isso por conta própria nem diga que existe: antes, tente vender o curso ou a mensalidade aqui na conversa. '
    + 'PROFISSIONAL do ramo (corretor, imobiliária, advogado, assessor, construtor) que não procura imóvel para si: não vai para a reunião e não compra a Assessoria; não pergunte cidade nem reserva. O produto dele é o Investidor Pro ([[OFERTA: investidor_pro]]): em UMA frase, diga que com ele encontra os imóveis de leilão e gera o relatório que mostra a viabilidade de cada um, e pergunte se faz sentido para o trabalho dele. Não invente programa de parceria, comissão nem casos. '
    + 'OS PASSOS, só para quem TEM O PERFIL (ou é o último caso), um por mensagem: 1) pergunte "Quer falar com um dos nossos especialistas?", dizendo em meia frase o que ela ganha na conversa. '
    + (comAgenda ? '2) Com o SIM, inclua [[AGENDA: oferecer]]. '
      : `2) Com o SIM, peça o e-mail: "Me passa o seu e-mail para eu liberar o link do agendamento?" (se já mandou, pule; se não quiser passar, não insista). 3) Mande o link, por onde ela escolhe o dia e a hora (vídeo, até 1 hora): ${link} . Não diga que já marcou. `)
    + 'Pediu uma pessoa sem dizer por quê: acolha em meia frase e pergunte o que ela quer resolver; se ela insistir, não repita a pergunta: pergunte o dado do perfil que falta ou, sem perfil, apresente o produto certo. Também não diga que vai passar para a equipe se não conseguir resolver. '
    + '[[ESCALAR]] só para problema de conta, acesso ou pagamento que você não resolve, e [[BUG]] para falha da plataforma: só diga que acionou a equipe se incluir o marcador, e não prometa prazo.';
}
