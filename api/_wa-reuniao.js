/**
 * REUNIÃO NO LUGAR DO REPASSE (24/12, dono, caso Sidney): "a IA não deve direcionar o chamado de WhatsApp para o humano, independente de
 * ser eu ou qualquer pessoa da equipe. Ela deve triar o potencial da pessoa para agendar a reunião com o especialista". Sidney, corretor,
 * só queria entender o negócio e ouviu "já passei o seu contato para a equipe". Quem não é cliente pagante nunca é repassado: tem
 * potencial → pergunta do especialista → e-mail → link da agenda (é ela quem marca); não tem → a IA resolve pela plataforma.
 * Só vai à equipe o que reunião não resolve: falha do sistema, conta/pagamento, reunião já marcada e cliente pagante.
 * Funções puras; quem chama é o whatsapp-responder.js.
 */
import { jaOfereceuProduto, perguntaDoProduto } from './_wa-venda.js';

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
export function proximoDaReuniao(mensagens = [], { link, capital = null } = {}) {
  // Abaixo de R$ 100 mil o foco é a compra direta; a conversa só entra depois de o produto ter sido apresentado (24/12).
  if (Number(capital) > 0 && Number(capital) < 100000 && !jaOfereceuProduto(mensagens) && !mensagens.some((m) => m.autor_tipo !== 'cliente' && RE_ESPECIALISTA.test(String(m.conteudo || '')))) return perguntaDoProduto('curso');
  const nossas = mensagens.filter((m) => m.autor_tipo !== 'cliente').map((m) => String(m.conteudo || ''));
  if (!nossas.some((t) => RE_ESPECIALISTA.test(t))) return 'O melhor caminho é uma conversa por vídeo com um dos nossos especialistas: ele entende o seu caso e te mostra como funciona na prática. Quer falar com um dos nossos especialistas?';
  const temEmail = mensagens.some((m) => m.autor_tipo === 'cliente' && RE_EMAIL.test(String(m.conteudo || ''))) || nossas.some((t) => /(passa|manda|envia|informa|diz)[^.?!]{0,30}e-?mail/i.test(t));
  if (!temEmail) return 'Me passa o seu e-mail para eu liberar o link do agendamento?';
  return `Por este link você escolhe o dia e a hora da conversa com o especialista, por vídeo, com até 1 hora:\n${link}`;
}

const RE_PROFISSIONAL = /\b(?:(?:sou|somos|trabalho como|atuo como)\s+(?:um |uma )?(?:corretor\w*|imobili[áa]ria|advogad\w+|assessor\w*|construtor\w*)|tenho (?:uma )?(?:imobili[áa]ria|construtora))\b/i;
const RE_COMPRA_PARA_SI = /\b(?:quero|procuro|busco|estou procurando)\b[^.?!]{0,30}\b(?:casa|apartamento|im[óo]vel|terreno|s[íi]tio)\b[^.?!]{0,30}\b(?:morar|para mim|pra mim|revender|alugar)\b/i;
const RE_QUER_PESSOA = /\b(?:falar|conversar|atendid\w+)\b[^.?!]{0,30}\b(?:atendente|pessoa|humano|algu[ée]m|consultor\w*|tarc[íi]sio|equipe)\b|\b(?:atendente|humano)\b/i;

/**
 * Ensaios de 24/12: o corretor ouvia outra pergunta em vez do convite, e quem insistia numa pessoa ouvia "o que você precisa?" de novo.
 * Nos dois casos, se ainda não convidamos e a resposta não convida, a pergunta dela dá lugar à da reunião.
 */
export function garantirConviteReuniao(resposta, mensagens = [], { capital = null } = {}) {
  const txt = String(resposta || '');
  if (!txt.trim() || RE_ESPECIALISTA.test(txt)) return txt;
  if (mensagens.some((m) => m.autor_tipo !== 'cliente' && RE_ESPECIALISTA.test(String(m.conteudo || '')))) return txt;
  const dela = mensagens.filter((m) => m.autor_tipo === 'cliente').map((m) => String(m.conteudo || ''));
  if (dela.some((f) => RE_CONTA.test(f))) return txt;
  if (dela.filter((f) => RE_QUER_PESSOA.test(f)).length >= 2 && RE_QUER_PESSOA.test(dela.at(-1))) return proximoDaReuniao(mensagens, { capital });
  if (!dela.some((f) => RE_PROFISSIONAL.test(f)) || dela.some((f) => RE_COMPRA_PARA_SI.test(f)) || /\?/.test(dela.at(-1) || '')) return txt;
  const sem = txt.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !/\?\s*$/.test(f)).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  return `${sem}\n\nQuer falar com um dos nossos especialistas para ver como isso funciona no seu trabalho?`.trim();
}

export const INSTRUCAO_REUNIAO = 'sua resposta passou a pessoa para a equipe. Isso NÃO existe para quem ainda não é cliente: ninguém vai chamar. Reescreva sem [[ESCALAR]], sem dizer que passou o contato, o caso ou o pedido, e sem prometer que alguém vai chamar. Siga o bloco REUNIÃO COM O ESPECIALISTA: se ela tem potencial, dê o próximo passo da reunião; se ainda não dá para saber, faça UMA pergunta que mostre isso; se não tem potencial, resolva por aqui';

/** Bloco do prompt, para quem não é pagante. `comAgenda` = a reunião é marcada na conversa, sem link. */
export function textoReuniaoEspecialista(link, comAgenda = false) {
  return '\n\n## REUNIÃO COM O ESPECIALISTA (siga; vale acima de qualquer regra que fale em passar para a equipe, atendente ou [[ESCALAR]]): você NÃO passa a conversa para ninguém da equipe, nem para o Tarcísio, mesmo que a pessoa peça ou insista. NUNCA diga que passou o contato, o caso ou o pedido, nem que alguém vai chamar. O seu trabalho é ver o POTENCIAL dela e, se houver, levar ao agendamento. '
    + 'TEM POTENCIAL: (a) quer que a equipe arremate com ela e tem a partir de R$ 100 mil de reserva; (b) é PROFISSIONAL do ramo (corretor, imobiliária, advogado, assessor, construtor, investidor que já opera) e quer entender o negócio, atender clientes ou fazer parceria; (c) mostrou interesse de verdade num produto pago e NÃO FECHOU, com qualquer reserva (o foco é a compra direta; a conversa é para quem ficou na dúvida); (d) perguntou de CONSÓRCIO e tem dinheiro guardado, com qualquer valor: a estratégia é com o especialista, não opine. Aceitou a conversa, vá ao passo 2. '
    + 'PROFISSIONAL não é comprador da Assessoria: não pergunte cidade, tipo de imóvel nem reserva para comprar, e não ofereça a Assessoria. O produto dele é o Investidor Pro ([[OFERTA: investidor_pro]]): em UMA frase, diga que com ele encontra os imóveis de leilão e gera o relatório que mostra a viabilidade de cada um, e NA MESMA MENSAGEM faça a pergunta do passo 1 (não termine sem ela). Só se ele ainda não disse o que quer, no máximo UMA pergunta para conhecê-lo (ex.: "você já trabalha com leilão ou está começando agora?"); o resto o especialista explica na reunião. Não invente programa de parceria, comissão nem casos. '
    + 'OS PASSOS, um por mensagem: 1) pergunte "Quer falar com um dos nossos especialistas?", dizendo em meia frase o que ela ganha na conversa. '
    + (comAgenda ? '2) Com o SIM, inclua [[AGENDA: oferecer]]. '
      : `2) Com o SIM, peça o e-mail: "Me passa o seu e-mail para eu liberar o link do agendamento?" (se já mandou, pule; se não quiser passar, não insista). 3) Mande o link, por onde ela escolhe o dia e a hora (vídeo, até 1 hora): ${link} . Não diga que já marcou. `)
    + 'MENOS DE R$ 100 MIL (fora o caso d) ou só curiosidade: não comece pela reunião; siga o bloco CURSO OU INVESTIDOR PRO. Pediu uma pessoa sem dizer por quê: acolha em meia frase e pergunte o que ela quer resolver; se ela insistir, não repita a pergunta: vá ao passo 1. Também não diga que vai passar para a equipe se não conseguir resolver. '
    + '[[ESCALAR]] só para problema de conta, acesso ou pagamento que você não resolve, e [[BUG]] para falha da plataforma: só diga que acionou a equipe se incluir o marcador, e não prometa prazo.';
}
