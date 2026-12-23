/**
 * OCULTAR TELEFONE E E-MAIL ao repassar mensagem entre cliente e advogado (23/12, dono).
 *
 * POR QUE: com o contato direto do outro lado, cliente e advogado podem fechar por fora e o BidPro é atravessado.
 * Quem repassa troca telefone e e-mail por asteriscos; os endereços do próprio BidPro ficam, porque é por eles
 * que a pessoa responde.
 *
 * O QUE NÃO PODE MUDAR: número de processo (CNJ), CPF, CNPJ, CEP, valores, datas, matrícula e linha digitável de
 * boleto. São o conteúdo do caso; por isso telefone só vale com DDD real e formato de telefone, ou logo depois de
 * "tel/cel/whats/fone". Na dúvida o número fica: a tela mostra o texto já trocado para quem envia conferir.
 *
 * NÃO alcança o que está dentro de anexo (PDF, foto).
 */
const EMAIL_OCULTO = '*****@*****';
const FONE_OCULTO = '(**) *****-****';
const NOSSO = /@(?:[a-z0-9-]+\.)*bidprobrasil\.com\.br$/i;

const DDD = '(?:1[1-9]|2[12478]|3[1-578]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9])';
// Fronteira: nada de dígito colado, nem por ponto/hífen/barra (é assim que CNJ, CPF, CEP e boleto continuam).
const ANTES = '(?<![\\d])(?<!\\d[.,\\-/])';
const DEPOIS = '(?![.,\\-/]?\\d)';
const S = '[\\s\\u00a0]*';
const FONES = [
  // com DDD entre parênteses, ou +55: fixo ou celular, qualquer separador
  new RegExp(`(?<![\\d])(?:\\+?55${S}[.-]?${S})?\\(${S}0?${DDD}${S}\\)${S}[.-]?${S}(?:9${S}[.-]?${S})?\\d{4}${S}[.-]?${S}\\d{4}${DEPOIS}`, 'g'),
  new RegExp(`\\+${S}55${S}[.-]?${S}${DDD}${S}[.-]?${S}(?:9${S}[.-]?${S})?\\d{4}${S}[.-]?${S}\\d{4}${DEPOIS}`, 'g'),
  // DDD solto + número com hífen ou espaço no meio: 75 99132-7395 · 11 3221 1234
  new RegExp(`${ANTES}(?:55[ -]?)?0?${DDD}[ .-]?(?:9[ .-]?)?\\d{4}-\\d{4}${DEPOIS}`, 'g'),
  new RegExp(`${ANTES}(?:55 ?)?0?${DDD} (?:9 ?)?[2-9]\\d{3} \\d{4}${DEPOIS}(?! \\d)`, 'g'),
  new RegExp(`${ANTES}0?${DDD} 9\\d{8}${DEPOIS}`, 'g'),
  // celular sem DDD, com hífen: 99132-7395
  new RegExp(`${ANTES}9[ .]?\\d{4}-\\d{4}${DEPOIS}`, 'g'),
];
// Tudo junto (75991327395 / 5575991327395): igual a um CPF sem pontuação, então só fora de contexto de documento.
const FONE_JUNTO = new RegExp(`${ANTES}(?:55)?${DDD}9\\d{8}${DEPOIS}`, 'g');
const DOC_ANTES = /(?:cpf|cnpj|rg|processo|autos|matr[ií]cula|protocolo|inscri[cç][aã]o|guia|conta|c[oó]digo|n[ºo°.]{1,2})[^\d\n]{0,12}$/i;
// Depois de "tel:", "whatsapp" etc. vale qualquer coisa com cara de número de telefone (8 a 13 dígitos).
const FONE_ROTULO = /(\b(?:tel(?:efones?|s)?|cel(?:ulares?|ular)?|whats(?:app)?|wpp|zap|fones?|contatos?)\b[.:\s–-]{0,5}(?:é\s+|n[ºo°]\s*)?)(\+?\(?\d[\d\s().-]{6,17}\d)(?![.,\-/]?\d)/gi;
const LINK_WA = /(?:https?:\/\/)?(?:wa\.me|(?:api|web)\.whatsapp\.com|chat\.whatsapp\.com)\/[^\s<>"')\]]+/gi;
// Site de escritório leva ao telefone em um clique (assinatura de e-mail de advogado quase sempre traz).
const SITE_ADV = /(?<![a-z0-9.-])(?:https?:\/\/)?(?:[a-z0-9-]{1,63}\.){1,5}adv\.br\b(?:\/[^\s<>"')\]]*)?/gi;
const EMAIL = /[a-z0-9](?:[a-z0-9._%+'-]*[a-z0-9_+-])?@(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}/gi;

export function ocultarContatos(texto) {
  if (texto === null || texto === undefined) return texto;
  let t = String(texto);
  t = t.replace(EMAIL, (e) => (NOSSO.test(e) ? e : EMAIL_OCULTO));
  t = t.replace(SITE_ADV, '[site oculto]');
  t = t.replace(LINK_WA, '[link de WhatsApp oculto]');
  t = t.replace(FONE_ROTULO, (tudo, rotulo, num) => {
    const n = num.replace(/\D/g, '').length;
    // 000.000.000-00 depois de "contato" ainda é CPF.
    if (n < 8 || n > 13 || /\d{3}\.\d{3}\.\d{3}-?\d{2}/.test(num)) return tudo;
    return `${rotulo}${FONE_OCULTO}`;
  });
  for (const re of FONES) t = t.replace(re, FONE_OCULTO);
  t = t.replace(FONE_JUNTO, (num, pos, inteiro) => (DOC_ANTES.test(inteiro.slice(Math.max(0, pos - 30), pos)) ? num : FONE_OCULTO));
  return t;
}

/** Nome de quem fala, para o outro lado: sem nome vinha o e-mail no lugar, que é o que se quer esconder. */
export function nomeSemContato(nome, padrao) {
  const n = String(nome || '').trim();
  return !n || ocultarContatos(n) !== n ? padrao : n;
}
