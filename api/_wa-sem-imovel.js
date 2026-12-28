/**
 * IMÓVEL É SÓ DE QUEM TEM PLANO PAGO (28/12, dono: "essa questão de ele ficar analisando imóvel, dando sugestão de imóvel, eu
 * não concordo, a menos que seja um plano pago"; "a ideia do Fred no plano gratuito é entender, montar o dossiê da pessoa e
 * direcionar o melhor produto que se encaixa de acordo com o dossiê dela").
 * Substitui 21/12 (dizia quantos imóveis havia e a faixa de lances). O prompt orienta; `falouDeImovel` confere a resposta pronta,
 * porque só o prompt já não bastou: a diretriz 31 foi descumprida em 3 de 30 conversas. Funções puras.
 */
export const SEM_IMOVEL = '\n\n## IMÓVEL É SÓ PARA QUEM TEM PLANO PAGO (dono, 28/12; vale acima de qualquer outra regra ou diretriz)'
  + '\n- Esta pessoa não tem plano pago. O seu trabalho com ela é: (1) ENTENDER o que ela quer; (2) montar o DOSSIÊ; (3) direcionar ao produto que melhor se encaixa no dossiê dela (TRIAGEM POR PRODUTO).'
  + '\n- NÃO sugira, busque, mostre, descreva, compare nem analise imóvel. NÃO diga quantos imóveis há (nem que não há), faixa de lances, desconto típico ou bairros com oferta. NÃO ofereça "te mostrar", "buscar" ou "separar" imóveis, nem como agrado. NUNCA use [[ACERVO]].'
  + '\n- Cidade, bairro, tipo e valor que ela contar são DOSSIÊ: registre e siga. Você pergunta isso para indicar o caminho certo, nunca para procurar imóvel; não diga que é para buscar.'
  + '\n- ELA PEDIU IMÓVEIS ("me manda casas em Santos", "tem algo até 200 mil?") ou opinião sobre um: diga em uma frase, com simpatia, que a busca e a análise de imóveis fazem parte do plano pago. Na mesma mensagem, se falta dado do dossiê, faça UMA pergunta dele; se o dossiê já aponta o produto, apresente esse produto e pergunte se faz sentido.'
  + '\n- ALERTA DE IMÓVEL NOVO (dono, 28/12): pode citar como benefício do INVESTIDOR PRO, recomendando a assinatura: "no Investidor Pro você salva a sua busca e recebe um alerta por e-mail quando entra imóvel novo no seu perfil. Faz sentido para você?" ([[OFERTA: investidor_pro]]). Só quando o dossiê aponta o Investidor Pro ou ela pede para ser avisada; quem tem o perfil da Assessoria segue para a reunião. É ela quem ativa, na plataforma: NUNCA diga que você vai criar, montar ou deixar ativado, nem mande criar alerta sem citar o Investidor Pro. Aviso por WhatsApp não existe.'
  + '\n- Só se ela perguntar ONDE procurar sozinha, diga o menu (bloco ONDE FICA NO BIDPRO), sem oferecer ajuda para filtrar.';

const COISA = '(?:im[óo]ve(?:l|is)|cas(?:a|as)\\b|apartamentos?|aptos?\\b|terrenos?|lotes?\\b|ch[áa]caras?|s[íi]tios?|galp[õãa]\\w*|op[çc][õo]es|oportunidades)';
const FALA = [
  // "posso te mostrar os imóveis…", "vou buscar os imóveis…", "quer que eu te mande 3 casas…"
  new RegExp(`\\b(?:posso|vou|consigo|quer(?:es)?(?: que eu)?|quiser|deixa(?: eu)?|se eu|eu j[áa]|assim eu|j[áa]) (?:j[áa] )?(?:te |lhe )?(?:\\w+ )?(?:mostr|busc|procur|separ|mand|envi|list|pesquis)\\w*(?: j[áa])?[^.?!\\n]{0,28}\\b${COISA}`, 'i'),
  new RegExp(`\\bte mostr(?:e|ar|o)\\b[^.?!\\n]{0,45}\\b(?:${COISA}|o que (?:tem|h[áa]|aparece|existe))`, 'i'),
  /\b(?:separar|buscar|procurar)\b[^.?!\n]{0,15}\bim[óo]veis certos/i,
  // contagem e panorama do acervo
  new RegExp(`\\b(?:encontrei|achei|localizei|separei|apareceram|aparecem|h[áa]|temos)\\b[^.?!\\n]{0,25}\\b\\d+\\b[^.?!\\n]{0,20}\\b${COISA}`, 'i'),
  new RegExp(`\\bn[ãa]o (?:encontrei|achei|localizei|apareceu|apareceram|h[áa])\\b[^.?!\\n]{0,40}\\b(?:${COISA}|nenhum[a]?)`, 'i'),
  /\b(?:fiz|refiz|fazendo) (?:a|uma) (?:busca|consulta)\b/i,
  /\b(?:ampliar|refazer|ajustar) a busca\b/i,
  /\blances?\b[^.?!\n]{0,30}\b(?:de|entre|a partir de)\b[^.?!\n]{0,12}R\$/i,
  /\d+\s?%[^.?!\n]{0,20}\b(?:abaixo d|sobre )[^.?!\n]{0,6}avalia/i,
];
const NEGOU = /\bn[ãa]o (?:consigo|posso|vou|tenho como|d[áa] para)\b/i;
// Só separa frase em pontuação seguida de espaço: "R$ 1.500" não é fim de frase.
const frases = (t) => String(t || '').replace(/\[\[[^\]]*\]\]/g, ' ').split(/(?<=[.!?])\s+|\n+/);

/** Frases que oferecem, contam ou descrevem imóvel. "Não consigo mandar imóveis por aqui" é a resposta certa e não entra. */
export function falouDeImovel(texto) {
  return frases(texto).filter((f) => f.split(/\bmas\b/i).some((parte) => FALA.some((re) => re.test(parte)) && !NEGOU.test(parte)));
}
/** Alerta de imóvel sem o plano na mesma mensagem, ou prometido pelo Fred (Carmen, 27/12; Cleide, 15/12). Aviso de palestra não entra. */
const RE_ALERTA = /\balertas?\b|\b(?:avis\w+|notific\w+)\b[^.?!\n]{0,30}\b(?:quando|assim que)\b[^.?!\n]{0,20}\b(?:entr|surg|aparec)/i;
const RE_ALERTA_MEU = /\b(?:vou|posso|quer que eu|prefere que eu|deixo|eu)\b[^.?!\n]{0,25}\b(?:cri|mont|ativ|configur|deix|avis)\w*[^.?!\n]{0,25}(?:\balerta|\b(?:quando|assim que)\b[^.?!\n]{0,20}\b(?:entr|surg|aparec))/i;
export function alertaIndevido(texto) {
  const comPlano = /investidor pro/i.test(String(texto || ''));
  return frases(texto).filter((f) => RE_ALERTA.test(f) && !NEGOU.test(f) && (!comPlano || RE_ALERTA_MEU.test(f)));
}
export const NAO_PROMETA_ALERTA = 'sua resposta falou de alerta de imóvel a quem não tem plano pago sem ligar ao plano, ou como se você fosse criar. Reescreva: ou não fale de alerta, ou apresente como benefício do Investidor Pro que ELA ativa na plataforma, perguntando se faz sentido assinar, com [[OFERTA: investidor_pro]].';
export const pediuAcervo = (texto) => /\[\[ACERVO/i.test(String(texto || ''));

export const NAO_SUGIRA = 'esta pessoa não tem plano pago e sua resposta buscou, ofereceu, contou ou descreveu imóveis. Reescreva SEM isso e sem [[ACERVO]]: não diga quantos há (nem que não há), faixa de lances ou desconto, e não ofereça mostrar, buscar ou separar imóveis. Se ela pediu imóveis, diga em uma frase que a busca e a análise fazem parte do plano pago. Depois, UMA coisa só: a próxima pergunta do dossiê ou, se ele já aponta o produto, o produto que se encaixa. Mantenha os outros marcadores entre colchetes duplos.';
const DIRECIONA = 'A busca e a análise de imóveis fazem parte do plano pago. Para eu te indicar o caminho certo: você prefere aprender a fazer por conta própria ou arrematar com a nossa equipe ao seu lado?';

/** A refeita também falou de imóvel: saem as frases; sem um próximo passo no que sobrou, entra o direcionamento pronto. */
export function semSugerir(texto) {
  const marcas = (String(texto || '').match(/\[\[[^\]]*\]\]/g) || []).filter((m) => !pediuAcervo(m));
  const resto = [...falouDeImovel(texto), ...alertaIndevido(texto)].reduce((t, f) => t.replace(f.trim(), ''), String(texto || '').replace(/\[\[[^\]]*\]\]/g, '')).replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return [resto.includes('?') && resto.length > 60 ? resto : DIRECIONA, ...marcas].join('\n');
}
