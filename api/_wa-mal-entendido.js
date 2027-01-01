/**
 * MAL-ENTENDIDOS QUE O PROMPT NÃO SEGUROU (29/12, dono). Conferência no código, sem chamada extra de IA. Funções puras.
 *
 * 1) "MEU IMÓVEL" (rugesantos648 e mais de 10 conversas): "Quero a assessoria para arrematar meu imóvel" é a frase pronta do anúncio, de quem
 *    PROCURA imóvel. O Fred respondia "arrematar um imóvel que já é seu" e "em qual cidade fica o imóvel?".
 * 2) PRESENCIAL (Carmen): a conversa com o especialista é só por vídeo. Ela perguntou "por que não pode ser pessoalmente, a conversa?" e ouviu
 *    que o especialista conduziria a visita às casas.
 */
const RE_FRASE_DO_ANUNCIO = /\barrematar (?:o )?meu im[óo]vel\b/i;
const RE_TEM_IMOVEL = /\b(?:meu|minha|nosso|nossa) (?:im[óo]vel|casa|apartamento|apto|terreno|s[íi]tio)\b|\b(?:perd|penhor|tom(?:ar|ou|aram)|despej|retomad)\w*/i;
const PERGUNTA_CIDADE = 'Em qual cidade ou região você procura o imóvel?';

/** `falas` = tudo o que a pessoa escreveu. Quem fala do próprio imóvel fora da frase do anúncio (penhora, venda) não é tocado. */
export function semImovelDela(texto, falas = []) {
  const txt = String(texto || '');
  if (!falas.some((f) => RE_FRASE_DO_ANUNCIO.test(String(f || '')))) return txt;
  if (falas.some((f) => RE_TEM_IMOVEL.test(String(f || '').replace(new RegExp(RE_FRASE_DO_ANUNCIO.source, 'gi'), ' ')))) return txt;
  let t = txt
    .replace(/\bim[óo]vel que j[áa] [ée] seu\b/gi, 'imóvel')
    .replace(/\barrematar (?:o )?seu im[óo]vel\b/gi, 'arrematar um imóvel')
    .replace(/\b(em (?:qual|que) cidade)(?: ou regi[ãa]o)? (?:ele )?(?:fica|est[áa])(?: o (?:seu )?im[óo]vel(?: que voc[êe] (?:quer|pretende|gostaria de) arrematar)?)?(?=\s*[?,.])/gi, '$1 ou região você procura o imóvel')
    .replace(/\b(em (?:qual|que) cidade)(?: ou regi[ãa]o)? ele (?:fica|est[áa])(?=\s)/gi, '$1 ou região você procura o imóvel');
  // "a ideia é vender ou manter": só faz sentido para dono de imóvel.
  if (/\bvender ou manter\b/i.test(t)) {
    t = t.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => !/\bvender ou manter\b/i.test(f)).join(' ')).join('\n').trim();
    if (!t.includes('?')) t = `${t}\n\n${PERGUNTA_CIDADE}`.trim();
  }
  return t;
}

export const SO_POR_VIDEO = 'Nesta etapa, a conversa com o especialista é somente por vídeo, e você participa pelo celular, de onde estiver.';
export const SOBRE_VISITA = 'A visita ao imóvel depende das regras de cada leilão: é o edital que diz se dá para visitar antes.';
const RE_PRESENCIAL = /\b(?:presencial(?:mente)?|pessoalmente|cara a cara)\b/i;
const RE_SEM_PROMESSA = /\b(?:n[ãa]o|nem|sem|somente|apenas|s[óo])\b|\bv[íi]deo\b/i;
const RE_IMOVEIS = /\b(?:casas?|im[óo]ve(?:l|is)|apartamentos?|aptos?|terrenos?|visit\w+)\b/i;
const RE_MARCANDO = /\b(?:hor[áa]rios?|reuni[ãa]o|especialista|agend\w+|marcar)\b/i;
const RE_ENCONTRO = /\b(?:conversa\w*|reuni(?:[ãa]o|[õo]es)|especialista|atendimento|voc[êe]s|encontr\w+|escrit[óo]rio)\b/i;

/**
 * Tira a promessa de encontro ou visita presencial e responde o que ela perguntou. `ultimas` = falas dela desde a nossa última mensagem.
 * Só para quem não é cliente: o acompanhamento presencial na posse existe no contrato da Assessoria.
 */
export function semPresencial(texto, ultimas = []) {
  const txt = String(texto || '');
  const dela = ultimas.map((f) => String(f || '')).join(' \n ');
  const perguntou = RE_PRESENCIAL.test(dela);
  // "Porque não pode ser pessoalmente" + "A conversa": o assunto é o encontro. "Quero ver as casas pessoalmente": é a visita.
  const visita = perguntou && RE_IMOVEIS.test(dela) && !RE_ENCONTRO.test(dela);
  const certa = visita ? SOBRE_VISITA : SO_POR_VIDEO;
  const promete = (f) => RE_PRESENCIAL.test(f) && !RE_SEM_PROMESSA.test(f) && !f.includes('[['); // marcador interno não é fala
  let tirou = false;
  const resto = txt.split('\n').map((l) => l.split(/(?<=[.!?])\s+/).filter((f) => { if (!promete(f)) return true; tirou = true; return false; }).join(' ')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const respondeu = visita ? /\bedital\b|\bvisit/i.test(resto) : /\bv[íi]deo\b/i.test(resto);
  if (!tirou && (!perguntou || respondeu)) return txt;
  // 01/01: quem nunca falou em encontro abria a conversa lendo "é somente por vídeo" só porque a frase retirada era nossa.
  if (!perguntou && resto && !RE_MARCANDO.test(resto)) return resto;
  return respondeu ? resto : [certa, resto].filter(Boolean).join('\n\n');
}

/** Nossa última mensagem já fechou com "quando decidir o dia e a hora, me avisa", sem pergunta: um "ok" não pede outra resposta. */
export const esperaElaEscolher = (nossa) => { const t = String(nossa || ''); return !t.includes('?') && /\bquando (?:quiser marcar|escolher|decidir)\b/i.test(t); };

/** Texto pronto da fila de recuperação: o motivo para segurar, ou null. Não reescreve, porque o dono aprovou aquele texto. */
export function motivoParaSegurar(texto, falas = []) {
  if (semPresencial(texto) !== String(texto || '')) return 'promete encontro ou visita presencial (a conversa é só por vídeo)';
  if (semImovelDela(texto, falas) !== String(texto || '')) return 'trata como da pessoa o imóvel que ela procura';
  return null;
}
