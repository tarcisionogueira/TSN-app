/**
 * RETOMADA DA CONVERSA PELO WHATSAPP (23/12, dono: "deveria interpretar o fluxo da conversa e falas do lead para garantir a condução
 * ao evento ou agendamento da assessoria ou, caso não tenha perfil de assessoria, a compra do curso ou mensalidade caso ache caro").
 *
 * Antes, quem ficava calado recebia textos fixos de rotinas que não se enxergavam: o Walkyr contou que não tinha assistido e procurava
 * a gravação, e ouviu "antes de eu te deixar à vontade…" às 8h00 e "passando para lembrar…" às 8h05, com o mesmo link e nenhuma
 * palavra sobre o que ele disse. Em 10 dias, 46 convites desses e nenhuma resposta.
 *
 * Agora: UMA mensagem nossa por silêncio, escrita a partir do que a pessoa falou, com UM caminho. O código decide o caminho, quando
 * calar e o que é repetição; a IA escreve. Funções puras, testadas em scripts/testes/wa-retomada.mjs.
 */
import { semMarcadorVazio } from './_wa-texto.js';
import { aceitouProduto } from './_wa-venda.js';
import { RE_CONTATO_PROMETIDO } from './_wa-fluxo.js';
import { GATILHOS, SEM_INSISTIR } from './_gatilhos.js';

const H = 3600e3;
const plano = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

/** Já mandamos algo por conta própria depois da última fala dela? Lembrete ou link da sala vale por 10 h: passado o evento, cabe UMA retomada. */
export const VALE_LEMBRETE_MS = 10 * H;
export function jaRetomada(conv, agora = Date.now()) {
  const deles = Date.parse(conv?.ultima_msg_deles_em || '');
  if (!Number.isFinite(deles)) return false;
  const depois = (v) => Date.parse(v || '') >= deles;
  return depois(conv.despedida_em) || depois(conv.retorno_em)
    || (depois(conv.palestra_lembrete_wa_em) && agora - Date.parse(conv.palestra_lembrete_wa_em) < VALE_LEMBRETE_MS);
}

/**
 * ÚLTIMA CHANCE (23/12, dono: "que a IA retome a conversa antes de acabar o tempo para mandar alguma mensagem"). Último momento decente para
 * escrever antes de a janela de 24 h fechar: 10 min antes; se fecha entre 21h e 9h, vale as 21h anteriores (Brasília = UTC-3: 21h é a virada
 * do dia em UTC); se cai durante a palestra para a qual foi convidada, 10 min antes de ela começar.
 */
const DIA = 24 * H, MIN = 60e3;
export function prazoDaRetomada(delesEm, eventoEm = null) {
  const deles = Date.parse(delesEm || '');
  if (!Number.isFinite(deles)) return NaN;
  let prazo = deles + DIA - 10 * MIN;
  const hora = new Date(prazo - 3 * H).getUTCHours();
  if (hora < 9 || hora >= 21) prazo = Math.floor(prazo / DIA) * DIA;
  const ev = Date.parse(eventoEm || '');
  if (prazo > ev - 10 * MIN && prazo < ev + 2 * H) prazo = ev - 10 * MIN;
  return prazo;
}
/** Está na última hora útil para falar com ela? */
export function ultimaChance(delesEm, agora = Date.now(), eventoEm = null) {
  const falta = prazoDaRetomada(delesEm, eventoEm) - agora;
  return falta > 0 && falta <= H;
}
/** A última fala é da IA e já foi um recomeço (3 h ou mais depois da dela, há menos de 10 h)? Então não cabe outro. */
export function toqueRecente(delesEm, nossaEm, agora = Date.now()) {
  const nossa = Date.parse(nossaEm || '');
  return nossa - Date.parse(delesEm || '') >= 3 * H && agora - nossa < VALE_LEMBRETE_MS;
}
/** Lembrete desta palestra já saiu no dia dela e ela ainda não começou: ele é a mensagem deste silêncio. */
export function lembradaDoEvento(conv, eventoEm, agora = Date.now()) {
  const ev = Date.parse(eventoEm || ''), l = Date.parse(conv?.palestra_lembrete_wa_em || '');
  return agora < ev && l >= Date.parse(conv?.ultima_msg_deles_em || '') && ev - l < 13 * H;
}

/**
 * ADIOU (24/12, Geovane): "Quando eu for comprar aí falo com vcs" recebeu outra pergunta. É despedida educada: ela diz que NOS procura depois.
 * "Quando eu receber, falo com quem?" é dúvida, e "quando for a data vocês me avisam?" é pedido: os dois ficam de fora pelo "?".
 */
const RE_PROCURO = '(?:(?:te|lhe|vos|os|as) )?(?:falo|chamo|procuro|aviso|retorno|volto|entro em contato|dou (?:um )?(?:retorno|toque))|(?:vou (?:te |lhe )?|irei )(?:falar com|chamar|procurar|avisar|retornar|voltar|entrar em contato)';
const RE_ADIOU = new RegExp(`\\b(?:quando|assim que|na hora que|no dia que|se) .{2,60}?\\b(?:${RE_PROCURO})\\b|\\b(?:(?:mais )?(?:pra|para) (?:a )?frente|mais tarde|(?:no )?ano que vem|(?:em )?janeiro|qualquer coisa|futuramente) .{0,20}?\\b(?:${RE_PROCURO})\\b`);
export const adiou = (t) => { const x = plano(t); return !x.includes('?') && RE_ADIOU.test(x); };

const RE_HOSTIL = /charlat|golpistas?\b|picaret|enganador|bando de|\bspam\b|(?:para|pare|parem|chega) (?:de|com) (?:me )?(?:mand|envi|mensag)|enchendo/;
const RE_ENCERROU = /\b(?:tchau|vou (?:pensar|(?:estudar|analisar|avaliar|ver) .{0,25}(?:calma|tempo|tudo|isso))|depois (?:eu )?(?:te )?(?:falo|retorno|volto|chamo|vejo)|pode deixar|deixa(?:r)? (?:como esta|(?:pra|para) la)|agora nao|nao (?:quero|tenho interesse|preciso))\b|^(?:nao\W+)?(?:muito )?(?:obrigad[oa]|obg\w*|valeu|vlw)\W*$/;
/** 'hostil' (acusou ou mandou parar: silêncio sempre) · 'encerrou' (se despediu: não insistir) · null. Vale a última fala com conteúdo. */
export function humorDaPessoa(falas = []) {
  const ts = falas.map(plano).filter(Boolean);
  if (ts.slice(-3).some((t) => RE_HOSTIL.test(t))) return 'hostil';
  const ult = [...ts].reverse().find((t) => !/^(?:ok|okay|blz|beleza|ta bom|👍\S*)\W*$/u.test(t)) || '';
  return RE_ENCERROU.test(ult) || adiou(ult) ? 'encerrou' : null;
}

/**
 * LINK DA PALESTRA (23/12): o Helio disse "vamos deixar como está, muito obrigado" e recebeu o link uma hora depois; o Antônio, que nos chamou
 * de charlatão, também. Fica de fora quem está irritada ou dispensou o assunto na última fala com conteúdo. "Obrigado" sozinho e "vou pensar"
 * NÃO dispensam: a palestra é gratuita e muita gente agradece o convite.
 */
const RE_DISPENSOU = /\bdeixa(?:r)? (?:como|do jeito que) (?:esta|ta)\b|\bdeixa(?:r)? (?:pra|para) la\b|\bnao tenho (?:mais )?interesse\b|\bagora nao\b|\bnao (?:quero|preciso)(?: mais)?(?:,? (?:muito )?obrigad\w*| participar.*| receber.*)?\W*$|\b(?:desisti|sem interesse)\b/;
export function dispensouLink(falas = []) {
  if (humorDaPessoa(falas) === 'hostil') return true;
  const ult = [...falas].map(plano).reverse().find((t) => t && !/^(?:ok|okay|blz|beleza|ta bom|(?:muito )?obrigad[oa]|valeu|vlw|👍\S*)\W*$/u.test(t)) || '';
  return RE_DISPENSOU.test(ult);
}

const RE_CARO = /\b(?:caro|cara demais|muito alto|nao tenho (?:esse|esse valor|condicoes|dinheiro)|sem (?:dinheiro|condicoes)|fora do (?:meu )?orcamento|pesad[oa]|apertad[oa])\b/;
/**
 * Um caminho só: assessoria (veio por ela, já demonstrou interesse) → evento (há um por acontecer e ela não recusou nem assistiu)
 * → pro (achou o curso caro) → solucao (Assessoria só com o perfil completo; senão o curso).
 */
/**
 * Convite ao especialista na retomada: SÓ para quem tem o perfil da Assessoria (`apta`; 27/12, dono, no lugar da "última cartada" com
 * qualquer reserva), já conversou de verdade (4 falas ou mais), já recebeu oferta e não comprou. Um convite só.
 */
export function cabeEspecialista({ conv = {}, falas = [], nossas = [], apta = false } = {}) {
  return apta === true && passouOferta({ conv, falas, minimo: 1 }) && !nossas.some((t) => /especialista/.test(plano(t)));
}
/** Já conversou e deixou passar `minimo` ofertas de produto. */
export function passouOferta({ conv = {}, falas = [], minimo = 1 } = {}) {
  const ofertas = (Array.isArray(conv?.ofertas) ? conv.ofertas : []).filter((o) => o?.produto && o.produto !== 'assessoria');
  return ofertas.length >= minimo && falas.length >= 4;
}
/** Horários da reunião oferecidos por último (nas 6 últimas mensagens nossas) e sem escolha. Puro. */
export const horarioEmAberto = (nossas = []) => nossas.slice(-6).some((t) => /horarios livres/.test(plano(t)));
/** Assuntos de ASSUNTOS que a ficha já responde: a retomada não pergunta de novo, mesmo que a pergunta antiga não esteja no histórico lido. */
export function assuntosSabidos(perfil = {}) {
  const tem = (v) => (Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && v !== '');
  const p = perfil || {};
  // "50 a 150 mil" não diz se chega aos R$ 100 mil da reunião: aí a reserva ainda pode ser perguntada.
  const faixa = p.perfil_ia?.divergencias?.faixa_capital || p.faixa_capital;
  return [tem(p.cidades_interesse) && 'a cidade', tem(p.perfil_investidor) && 'morar ou investir',
    (Number(p.capital_disponivel) > 0 || (tem(faixa) && faixa !== '50_150k')) && 'a reserva', tem(p.perfil_ia?.caminho) && 'aprender ou a equipe fazer'].filter(Boolean);
}
export function caminhoDaRetomada({ conv = {}, falas = [], assessoria = false, recusou = false, grupo = null, nossas = [], apta = false } = {}, agora = Date.now()) {
  const ofertas = Array.isArray(conv?.ofertas) ? conv.ofertas : [];
  if (assessoria || conv?.interesse === 'assessoria' || ofertas.at(-1)?.produto === 'assessoria') return 'assessoria';
  const caro = ofertas.some((o) => ['curso', 'combo'].includes(o?.produto)) && falas.slice(-4).some((t) => RE_CARO.test(plano(t)));
  if (caro && !ofertas.some((o) => o?.produto === 'investidor_pro')) return 'pro';
  if (grupo?.data && Date.parse(grupo.data) > agora && !recusou && !conv?.palestra_assistiu_em) return 'evento';
  return cabeEspecialista({ conv, falas, nossas, apta }) ? 'especialista' : 'solucao';
}

// Depois da avaliação da palestra (24/12, dono; quem decide é retomadaDaPalestra). `pronto` sai se a IA fugir do caminho nas tentativas.
const DA_PALESTRA = {
  palestra_oferta: {
    texto: () => 'CAMINHO = TREINAMENTO: ela gostou da palestra e não respondeu à pergunta sobre o treinamento. Fale SÓ do Pronto para Arrematar em 7 Dias: UM benefício concreto, diferente do que já foi dito, em uma frase, e termine perguntando, em outras palavras, se faz sentido para ela começar por ele. Uma pergunta só, que dê para responder com "sim". SEM link e sem preço. NÃO pergunte objetivo, cidade, reserva, prazo nem experiência, e não ofereça Assessoria, equipe nem outra opção.',
    ok: (t) => /treinamento|pronto para arrematar/.test(t) && /(?:faz sentido|garantir|quer comecar|vamos comecar|topa)[^.!?]*\?\W*$/.test(t) && !/\bou\b[^.!?]*\?|assessoria|especialista|\bequipe\b/.test(t),
    motivo: 'fale só do treinamento e termine com uma única pergunta de "faz sentido para você", sem alternativa com "ou"',
    pronto: 'Muita gente trava na hora de decidir se uma oportunidade de leilão compensa de verdade. O treinamento mostra essa conta na prática, passo a passo.\n\nFaz sentido para você?',
  },
  palestra_opiniao: {
    texto: () => 'CAMINHO = OPINIÃO: ela não gostou (ou achou regular) e ainda não disse o motivo. Só peça a opinião de novo, de um jeito fácil de responder, por exemplo dando duas ou três opções (o conteúdo, o tempo, a forma de explicar). Não se justifique, NÃO ofereça produto nem reunião e NÃO pergunte objetivo, cidade ou reserva.',
    ok: (t) => /\?\W*$/.test(t) && !/treinamento|curso|investidor pro|assessoria|especialista|reserva|\bcidade\b/.test(t),
    motivo: 'só peça a opinião sobre a palestra, sem produto, reunião ou pergunta de perfil',
    pronto: 'A sua opinião ajuda a gente a melhorar de verdade. O que mais pesou para você na palestra: o conteúdo, o tempo ou a forma de explicar?',
  },
  palestra_reuniao: {
    texto: () => 'CAMINHO = REUNIÃO: ela criticou a palestra, já contou o motivo e tem o perfil da Assessoria. Cite o ponto dela em meia frase, diga que numa conversa por vídeo dá para olhar o caso DELA e pergunte se quer falar com um dos nossos especialistas. Não ofereça produto.',
    ok: (t) => /especialista[^?]*\?/.test(t) && !/treinamento|\bcurso\b|investidor pro/.test(t),
    motivo: 'pergunte se ela quer falar com um dos nossos especialistas, sem oferecer produto',
    pronto: 'Pelo que você contou, uma conversa por vídeo ajuda mais do que uma palestra, porque olha só o seu caso. Quer falar com um dos nossos especialistas?',
  },
  palestra_curso: {
    texto: () => 'CAMINHO = TREINAMENTO DEPOIS DA CRÍTICA: ela criticou a palestra, já contou o motivo e não tem o perfil da reunião. Cite o ponto dela em meia frase, diga em uma frase como o Pronto para Arrematar em 7 Dias vai além do que ela viu e termine perguntando se faz sentido para ela. Uma pergunta só. SEM link e sem preço. Não cite reunião, equipe nem Assessoria.',
    ok: (t) => /treinamento|pronto para arrematar/.test(t) && /(?:faz sentido|quer comecar|vamos comecar|topa)[^.!?]*\?\W*$/.test(t) && !/assessoria|especialista|reuniao/.test(t),
    motivo: 'fale só do treinamento, sem citar reunião, e termine com uma única pergunta de "faz sentido para você"',
    pronto: 'O que você apontou faz sentido: uma palestra fica no geral. O treinamento vai passo a passo, em aulas curtas, até você saber fazer a conta de um imóvel.\n\nFaz sentido para você?',
  },
  especialista: {
    texto: () => 'CAMINHO = ESPECIALISTA (ela tem o perfil da Assessoria): vocês já conversaram, ela já recebeu a oferta e não fechou. Não ofereça produto de novo nem cobre se viu o link. Retome UM ponto do caso dela, diga em meia frase o que ela ganha numa conversa por vídeo e pergunte se quer falar com um dos nossos especialistas.',
    ok: (t) => /especialista[^?]*\?/.test(t) && !/treinamento|\bcurso\b|investidor pro/.test(t),
    motivo: 'pergunte se ela quer falar com um dos nossos especialistas, sem oferecer produto',
    pronto: 'Às vezes o que falta é alguém olhar o seu caso com calma, com os seus números e a sua região. Quer fazer isso por vídeo com um dos nossos especialistas?',
  },
  // 29/12 (Carmen): recebeu os horários da reunião, disse "vou ver" e a retomada perguntou a reserva que ela já tinha contado.
  horario: {
    texto: () => 'CAMINHO = HORÁRIO DA REUNIÃO: ela já recebeu os horários da conversa por vídeo com o especialista e ainda não escolheu. Diga em meia frase o que ela ganha nessa conversa, ligado ao caso dela, e pergunte qual dia e horário fica melhor. NÃO liste horários nem escreva data, NÃO pergunte cidade, objetivo nem reserva e não ofereça produto. A reunião é por vídeo: não fale em visita nem em encontro pessoal.',
    ok: (t) => /\b(?:horarios?|dia)\b[^.!?]*\?\W*$/.test(t) && !/treinamento|\bcurso\b|investidor pro|100 mil|pessoalmente|presencial/.test(t),
    motivo: 'pergunte só qual dia e horário ela prefere para a conversa por vídeo, sem reserva, produto ou encontro pessoal',
    pronto: 'Na conversa por vídeo, o especialista olha o seu caso e explica cada etapa da compra.\n\nAlgum dos horários que te passei serve, ou prefere outro dia?',
  },
  palestra_perfil: {
    texto: ({ falta }) => `CAMINHO = PERFIL: ela criticou a palestra e já contou o motivo. Cite o ponto dela em meia frase e pergunte ${falta}, de um jeito fácil de responder. Não ofereça produto nem reunião nesta mensagem.`,
    ok: (t) => /\?\W*$/.test(t) && !/treinamento|\bcurso\b|investidor pro/.test(t), motivo: 'faça só a pergunta que falta, sem oferecer produto', pronto: '',
  },
};
/** A mensagem fugiu do caminho pós-palestra? Devolve o motivo (para a nova tentativa) ou null. Outros caminhos: sempre null. */
export const foraDoCaminho = (caminho, texto) => {
  if (!DA_PALESTRA[caminho]) return null;
  if ((String(texto || '').match(/\?/g) || []).length > 1) return 'fez mais de uma pergunta: deixe só a última, a do próximo passo';
  return DA_PALESTRA[caminho].ok(plano(texto)) ? null : DA_PALESTRA[caminho].motivo;
};
export const textoProntoDoCaminho = (caminho) => DA_PALESTRA[caminho]?.pronto || '';

const TEXTO_CAMINHO = {
  ...Object.fromEntries(Object.entries(DA_PALESTRA).map(([k, v]) => [k, v.texto])),
  evento: ({ quando, convidada }) => `CAMINHO = EVENTO: levar a pessoa à palestra gratuita e online com o Tarcísio, ${quando}. Chame de "palestra". O conteúdo dela é um só: o Tarcísio mostra na prática como analisar um imóvel de leilão antes do lance. Ligue isso ao caso dela em uma frase, com esse dia e hora, e NÃO diga que a palestra trata de outro tema (imóvel ocupado, posse, dívida, financiamento). `
    + (convidada ? 'Ela JÁ TEM o link do grupo: não mande de novo nem explique o grupo.' : 'O link da sala sai pelo grupo: diga isso em meia frase, sem escrever link (o sistema cola).')
    + ' Se ela disse que não conseguiu assistir ou procurava a gravação, diga só que a palestra passa de novo nesse dia e hora, sem explicar se existe gravação. Se ela recebeu o link de uma noite anterior e não disse se assistiu, pergunte se conseguiu ver e avise que tem de novo. Não ofereça produto nem fale preço.',
  assessoria: () => 'CAMINHO = ASSESSORIA: levar à conversa com um dos nossos especialistas. Se falta cidade, objetivo (investir ou morar), reserva, ou se quer aprender ou que a equipe faça por ela, NÃO repita a pergunta que ficou sem resposta, nem com outras palavras: diga em uma frase algo novo e útil para o caso dela (se ela só mandou a primeira mensagem, o que a equipe faz por ela) e pergunte OUTRO desses dados, o mais fácil de responder. Se já temos tudo, ela quer que a nossa equipe faça por ela e a reserva DISPONÍVEL é de R$ 100 mil ou mais (bem que ainda vai vender não conta), resuma o caso dela em uma frase e pergunte se quer falar com um especialista. Reserva menor que isso ou quer aprender a fazer: não convide para o especialista; apresente o curso ou o Investidor Pro pelo benefício e pergunte se faz sentido, sem link. Não convide para palestra nem grupo.',
  pro: () => 'CAMINHO = MENSALIDADE: ela achou caro ou não fechou o curso. Reconheça sem discutir e apresente o BidPro Investidor Pro pelo valor mensal do CATÁLOGO, ligado à cidade e ao imóvel que ela contou. Termine perguntando se esse caminho cabe melhor. Não ofereça o curso de novo.',
  solucao: ({ condicao }) => 'CAMINHO = SOLUÇÃO: não convide para palestra. SÓ se ela já disse a cidade, o objetivo, que quer que a nossa equipe faça por ela e que tem R$ 100 mil ou mais disponíveis hoje, o caminho é a ASSESSORIA: pergunte se quer falar com um especialista. Senão, não cite reunião: é o curso Pronto para Arrematar em 7 Dias, ligado à dificuldade que ela contou. '
    + `Se você ainda não sabe o objetivo ou a reserva dela, NÃO ofereça produto: faça a pergunta que falta. Se ela já recusou ou achou caro, desça um degrau (Investidor Pro mensal).${condicao ? ` A condição especial do curso vale até ${condicao}: diga o prazo, uma vez.` : ''}`,
};

/** A nota interna que vai à IA. `motivo`: 'silencio' | 'lembrete' | 'oferta' | 'devolvida'. */
export function instrucaoRetomada({ caminho, motivo = 'silencio', quando = '', convidada = false, condicao = '', produto = '', ultimaFala = '', evitar = '', falta = '' } = {}) {
  const contexto = {
    silencio: 'a pessoa parou de responder e esta é a sua chance de reatar a conversa (não diga isso a ela)',
    lembrete: 'o evento está chegando e a pessoa está calada',
    oferta: `a pessoa não respondeu depois que você apresentou ${produto || 'um produto'}`,
    devolvida: 'alguém da equipe conduzia esta conversa e a devolveu para você: continue do ponto em que a equipe parou, sem se apresentar de novo, sem anunciar a troca e sem repetir o que a equipe já disse ou perguntou',
  }[motivo];
  return `${contexto}. Releia a conversa inteira e escreva UMA mensagem curta (até 3 frases, no máximo 60 palavras) que continue o assunto DELA. `
    + (ultimaFala ? `A última coisa que ela disse foi: "${String(ultimaFala).slice(0, 300)}". ${['silencio', 'oferta'].includes(motivo) ? 'Você JÁ respondeu a isso na sua última mensagem: não confirme nem anote de novo; só volte a ela se havia uma pergunta que ficou sem resposta' : 'Comece por isso, principalmente se ficou sem resposta'}. ` : '')
    + 'Mostre que você lembra dela: puxe UM detalhe concreto que ela contou (cidade, tipo de imóvel, objetivo, medo, prazo), sem resumir a conversa toda. '
    + `${TEXTO_CAMINHO[caminho](({ quando, convidada, condicao, falta }))} `
    + `${GATILHOS} ${SEM_INSISTIR} `
    + 'Este caminho vale acima dos blocos INSCRIÇÃO, GRUPO, ESTÁGIO e ENCERRAMENTO. Use só o que ela contou; não invente fato. Não repita frase, pergunta nem link que já está na conversa: a pergunta que ficou sem resposta não volta nem com outras palavras. '
    + 'Vá direto ao assunto, sem cumprimento ("bom dia", "boa noite") e sem se apresentar: a conversa já começou. Não prometa resultado ("sem erro", "sem risco", "evitar qualquer risco", "garantido"). Proibido: "ao vivo", "gravação", "passando para lembrar", "antes de te deixar à vontade", "vou encerrar", "qualquer dúvida é só chamar", prometer que alguém vai chamar, pedir e-mail ou nome completo, mandar lista de imóveis. '
    + `Termine com UMA pergunta fácil de responder com uma palavra. Escreva só a mensagem${caminho === 'evento' ? '' : '; se citar um produto, inclua o marcador [[OFERTA: produto]]'}.`
    + (evitar ? ` ATENÇÃO: sua tentativa anterior foi recusada (${evitar}). Escreva diferente.` : '');
}

/**
 * DEPOIS DO NÃO (24/12, dono: "acompanhar, mas não insistir"). No ensaio, "não tenho interesse agora" recebeu outra pergunta de perfil. Agora,
 * quem dispensou não recebe pergunta nem convite, só a despedida (27/12: o convite ao especialista "para salvar a venda" acabou).
 */
export const semFrases = (txt, tira) => semMarcadorVazio(txt.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !tira(f)).join(' ').replace(/^(?:para|pra) .{0,80}:$/i, '')).join('\n')).replace(/\n{3,}/g, '\n\n').trim();
const RE_OFERTA = /treinamento|pronto para arrematar|investidor pro/;
export function depoisDoNao(resposta, mensagens = []) {
  const txt = String(resposta || '');
  const ehDela = (m) => (m.autor_tipo || m.autor) === 'cliente' || m.autor === 'pessoa';
  const fala = (m) => String(m.conteudo ?? m.texto ?? '');
  const falas = mensagens.filter(ehDela).map(fala), nossas = mensagens.filter((m) => !ehDela(m)).map((m) => plano(fala(m)));
  const ult = plano(falas.at(-1));
  // "Agora não" só é recusa se a nossa última mensagem ofereceu algo; pode ser resposta a "já deu algum lance?".
  if (!ult || !(adiou(ult) || (dispensouLink([ult]) && (/interesse|desisti/.test(ult) || RE_OFERTA.test(nossas.at(-1) || ''))))) return txt;
  return semFrases(txt, (f) => /\?\s*$/.test(f)) || 'Tudo bem, obrigado por me dizer.';
}

/**
 * TERCEIRA OFERTA IGUAL (24/12, Geovane): já tinha visto o curso várias vezes, com link, respondeu "quero um imóvel barato" e a IA ofereceu o
 * curso de novo. Quem já recebeu a MESMA oferta duas vezes e não comprou não recebe a terceira: a IA só responde ao que ela disse. Não vale quando ela pede preço, link ou o próprio produto, disse sim, ou acabou de avaliar a
 * palestra (regra do dono: Muito boa recebe a pergunta da oferta). Puro.
 */
const PRODUTOS = [/\b(?:curso|treinamento)\b|pronto para arrematar/, /investidor pro/];
const RE_PEDIU_PRODUTO = /\b(?:preco|custa|custo do|quanto (?:e|fica|sai)|valor d[oe]|qual (?:e )?o valor|link|curso|treinamento|investidor pro|plano|mensalidade|assinatura|garantia|parcel\w*|cartao|pix|boleto|pag(?:ar|uei|amento)|comprovante|inscri\w+|matricular|aprend\w+|aulas?|vaga)\b/;
const RE_POS_NOTA = /avalia a palestra|o que voce mais gostou/;
const PERGUNTA_ABERTA = 'O que mais te deixa em dúvida sobre leilão hoje?';
export function semTerceiraOferta(resposta, mensagens = []) {
  const txt = String(resposta || ''), p = plano(txt);
  const vende = (t, re) => re.test(t) && (/\?/.test(t) || /https?:\S*\/p\/curso|#\/planos/.test(t));
  const re = PRODUTOS.find((r) => vende(p, r));
  if (!re || aceitouProduto(mensagens)) return txt;
  const conv = mensagens.map((m) => ({ dela: m.autor_tipo === 'cliente', t: plano(m.conteudo) })).filter((m) => m.t);
  const i = conv.findLastIndex((m) => !m.dela);
  const dela = conv.slice(i + 1).map((m) => m.t);
  if (!dela.length || dela.some((t) => RE_PEDIU_PRODUTO.test(t)) || RE_POS_NOTA.test(conv[i]?.t || '')) return txt;
  // Resposta a "quanto custa?" não é oferta nova: não entra na conta.
  const ofertas = conv.filter((m, k) => !m.dela && vende(m.t, re) && !(conv[k - 1]?.dela && RE_PEDIU_PRODUTO.test(conv[k - 1].t))).length;
  if (ofertas < 2) return txt;
  const base = semFrases(txt, (f) => /\?\s*$/.test(f) || re.test(plano(f)) || /https?:/.test(f));
  // 29/12: cortada a oferta, saiu só "Anotado, São Paulo." e a conversa parou. Resposta curta ganha uma pergunta aberta, uma vez só.
  if (base && base.length < 60 && !base.includes('?') && !conv.some((m) => !m.dela && /te deixa em duvida sobre leilao/.test(m.t))) return `${base}\n\n${PERGUNTA_ABERTA}`;
  return base || 'Entendi. Quando quiser olhar um imóvel ou tirar uma dúvida, é só me chamar por aqui.';
}

const palavras = (t) => new Set((plano(t).replace(/https?:\S+/g, ' ').match(/[a-z0-9]{4,}/g)) || []);
/** Quanto de `a` já estava em `b` (0 a 1), por palavras. */
export function repeticao(a, b) {
  const x = palavras(a), y = palavras(b);
  if (x.size < 5) return 0;
  return [...x].filter((p) => y.has(p)).length / x.size;
}
const RE_ELOGIO = /^\W*(?:[a-z]+, )?(?:que bom|fico (?:muito )?(?:feliz|contente)|bom saber|legal) (?:que|saber)/;
const RE_CHAVAO = /passando (?:aqui )?(?:so )?para lembrar|deixar a vontade|encerrar (?:o |nosso |este )?atendimento|e so (?:me )?chamar/;
const RE_APRESENTACAO = /\baqui e o fred\b|\bsou o fred\b|assistente virtual/;
const RE_CUMPRIMENTO = /^\W*(?:(?:oi|ola)\b[^.!?]{0,30}[.!?,]\s*)?(?:bom dia|boa tarde|boa noite)\b/;
const RE_TEMA = /\b(?:des)?ocupa(?:d|c)|\bimissao\b|\bposse\b|\bdividas?\b|\bfinancia/;
const RE_EVENTO = /\b(?:palestra|aula|transmissao|apresentacao)\b/;
const RE_CHAMAR = /\b(?:especialistas?|equipe|alguem|consultor(?:es|a)?)\b[^.!?]{0,40}\b(?:te|lhe) (?:cham|lig|procur)\w+|\b(?:te|lhe) (?:chamar|ligar) para convers/;
const RE_PROMESSA = /\b100 ?% segur|\b(?:evit|elimin|afast|tir)\w* (?:qualquer|todo|todos os|o) riscos?\b|\b(?:zero|nenhum) riscos?\b|\bsem errar\b|\bsem (?:nenhum )?(?:erros?|riscos?|surpresas?|armadilhas?)\b|\bsem cair em\b|\b(?:lucro|retorno|resultado) (?:garantid|cert)o\b/;
const perguntas = (t) => String(t || '').match(/[^.!?\n:]+\?/g) || [];
// 28/12: com a trava só por palavras, "morar ou investir" e "quanto tem guardado" ainda voltaram escritos de outro jeito. Aqui vale o ASSUNTO.
const ASSUNTOS = [
  ['a cidade', /\b(?:qual|quais|que|uma|alguma|sua) (?:cidades?|regiao|regioes|lugar(?:es)?)\b|\bonde (?:voce )?(?:quer|procura|pretende|pensa)/],
  ['morar ou investir', /\bmorar\b.{0,60}\b(?:invest|alug|revend|renda|ganhar)|\b(?:invest|alug|revend|renda)\w*.{0,60}\bmorar\b/],
  ['a reserva', /\b(?:r\$ ?)?100 mil\b|\bquanto voce tem\b|\bvalor aproximado\b|\bquanto (?:voce )?(?:tem|pensa em|pretende|quer) (?:guardad|separad|disponi|invest|reserv)\w*|\b(?:reserva|valor|dinheiro|capital) (?:guardad|separad|disponi)\w*/],
  ['aprender ou a equipe fazer', /\baprender\b.{0,80}\b(?:equipe|arrematar com|comprar logo)|\b(?:comprar|arrematar) (?:logo|ja)\b.{0,60}\baprender\b/],
];
/** Assunto do dossiê que a mensagem pergunta, ou null. Puro. */
export const assuntoDaPergunta = (t) => ASSUNTOS.find(([, re]) => perguntas(t).some((p) => re.test(plano(p))))?.[0] || null;
/**
 * RETOMADA SEM PRÓXIMO PASSO (29/12): a Elza escolheu só o dia da reunião e ouviu "ficou para 04/01", sem nenhuma pergunta: parecia marcada e não
 * estava. A retomada só sai para quem NÃO tem reunião futura: ela não pode dar a entender que tem, e termina sempre com uma pergunta. Puro.
 */
const RE_JA_MARCADA = /\b(?:ficou|esta|ja esta|foi) (?:marcad[ao]|agendad[ao]|confirmad[ao])|\bficou (?:para|pra) (?:o dia )?(?:\d|segunda|terca|quarta|quinta|sexta|amanha)/;
export function faltaProximoPasso(texto) {
  if (RE_JA_MARCADA.test(plano(texto))) return 'deu a entender que a reunião está marcada, e não está: pergunte qual dia e horário ela prefere';
  return /\?/.test(String(texto || '')) ? null : 'terminou sem pergunta: feche com uma pergunta fácil de responder';
}
// 30/12 (Neuza): "Anotado, tarde então. Antes de marcar, preciso entender…" voltou seis horas depois como "Tarde anotado. Mas antes de marcar,
// preciso entender…". A pergunta era outra, então as travas de cima não viam. Olha as duas últimas nossas, fora nomes de produto e do convite.
const RE_OI = /^\W*(?:oi|ola)\b/;
const RE_RECONFIRMA = /^\W*(?:[a-z]+\W+){0,3}(?:anotad[oa]|anotei|combinado|registrad[oa])\b/;
const FIXAS = /pronto para arrematar em 7 dias|falar com um dos nossos especialistas|um dos nossos especialistas|faz sentido para voce/g;
const seq = (t) => { const p = plano(t).replace(/https?:\S+/g, ' ').replace(FIXAS, ' | ').match(/[a-z0-9]+|\|/g) || []; return p.map((_, i) => p.slice(i, i + 5)).filter((x) => x.length === 5 && !x.includes('|')).map((x) => x.join(' ')); };
export function requentada(texto, nossas = []) {
  if (!nossas.length) return null;
  if (RE_OI.test(plano(texto))) return 'cumprimentou no meio da conversa: vá direto ao assunto';
  if (RE_RECONFIRMA.test(plano(texto))) return 'confirmou de novo algo que você já confirmou: comece por algo novo e útil para o caso dela';
  const antes = new Set(nossas.slice(-2).flatMap(seq));
  return seq(texto).some((s) => antes.has(s)) ? 'repetiu um trecho da sua mensagem anterior: escreva de outro jeito, com algo novo' : null;
}
/** Por que esta mensagem não pode sair; null = pode. */
export function motivoRecusa(texto, nossas = [], { eventoEm = null, sabidos = [] } = {}) {
  const t = String(texto || '').trim();
  if (t.length < 15) return 'vazia';
  if (t.length > 700) return 'longa demais';
  if (RE_CHAVAO.test(plano(t))) return 'usou frase pronta proibida';
  if (/\bao vivo\b|\bgrava(?:cao|coes|d[ao]s?)\b/.test(plano(t).replace(/cursos? gravados?/g, ' '))) return 'disse "ao vivo" ou falou de gravação';
  // Por frase: acolher o medo dela numa frase e convidar na outra é certo; dizer que a palestra trata daquilo, não.
  if (plano(t).split(/[.!?]+/).some((f) => RE_EVENTO.test(f) && RE_TEMA.test(f))) return 'atribuiu à palestra um tema que ela não anuncia: acolha o medo dela em uma frase e, em outra, diga só que a palestra mostra como analisar um imóvel de leilão antes do lance';
  // O Marcos (23/12) ouviu só "conseguiu acompanhar ontem?": sem o próximo horário, a mensagem não leva à palestra.
  if (eventoEm) {
    const hora = new Date(Date.parse(eventoEm) - 3 * H).getUTCHours();
    if (!new RegExp(`\\b${hora} ?(?:h|:)`).test(plano(t))) return `não disse que a palestra é às ${hora}h: diga o dia e a hora`;
  }
  if (RE_PROMESSA.test(plano(t))) return 'prometeu resultado ou ausência de risco';
  if (RE_ELOGIO.test(plano(t))) return 'reabriu com elogio que ela já ouviu: comece por algo novo e útil para ela, com um dos gatilhos';
  if (RE_CUMPRIMENTO.test(plano(t))) return 'cumprimentou no meio da conversa';
  if (nossas.length && RE_APRESENTACAO.test(plano(t))) return 'se apresentou de novo';
  if (RE_CHAMAR.test(plano(t)) || RE_CONTATO_PROMETIDO.test(t)) return 'prometeu que alguém vai chamar: ninguém vai; siga o caminho com uma pergunta';
  if (nossas.some((n) => repeticao(t, n) >= 0.65)) return 'repete mensagem que ela já recebeu';
  // Ensaio de 23/12: a mensagem era nova e a PERGUNTA era a mesma, palavra por palavra.
  if (perguntas(t).some((p) => nossas.some((n) => perguntas(n).some((q) => repeticao(p, q) >= 0.8 || repeticao(q, p) >= 0.8)))) return 'repete uma pergunta já feita: pergunte de outro jeito, por exemplo com duas faixas para escolher';
  const velha = eventoEm ? null : requentada(t, nossas);
  if (velha) return velha;
  const assunto = assuntoDaPergunta(t);
  if (assunto && sabidos.includes(assunto)) return `ela já contou ${assunto}: use isso e pergunte outra coisa`;
  if (assunto && nossas.some((n) => assuntoDaPergunta(n) === assunto)) return `já perguntamos sobre ${assunto}: traga algo novo e pergunte outro assunto`;
  return null;
}
