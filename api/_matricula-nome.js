// O NOME DO ANEXO, OU O NOME DO ARQUIVO, DIZ "MATRÍCULA"? (11/12, dono: "não pode ficar acontecendo essa de mesmo
// leiloeiro disponibilizando a gente não ter o documento"). Espelho em JS de public.anexo_parece_matricula (migração
// 20261212_matricula_pelo_nome_e_arquivo.sql) — quem muda um, muda o outro.
//
// Formas que a inspeção de 11/12 achou publicadas e não reconhecidas:
//   "Documento" + arquivo "1._Matr%C3%ADcula_xxx.pdf" (ALFA) · "matr_cula…pdf" (Astavero: o acento vira "_") ·
//   "Certidão de Ônus_Lote 02.pdf" (SUPORTE) · "CERTIDÃO IMOBILIARIA" · "RI n. 138.611 - SP" (BRITES) ·
//   "lote 1 - certidao 638435 - 375072 - t 31960" (código ARISP: SUPERBID/KRON).
const sem = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const RE_MATR = /matr(?!iz)|(^|[^a-z])mat\.?\s*\d|(^|[^a-z])mat([^a-z]|$)|inteiro.?teor|onus.?reais|(^|[^a-z])rgi([^a-z]|$)/;
const RE_RI_NUM = /(^|[^a-z])ri\s*n[º°o.]?\s*\.?\s*\d/;
const RE_CERTIDAO = /certidao\s+(d[eo]\s+)?(imovel|imobili|onus)|certidao[\s_-]+(?=[0-9a-z]*\d)[0-9a-z]{5,}[\s_-]+[0-9a-z]{3,}/;
const RE_CERTIDAO_OUTRA = /negativ|debito|tribut|trabalh|falencia|protest|distribui|federal|municipal|estadual|fiscal/;
const RE_NOME_GENERICO = /^\s*(documentos?( do lote)?|arquivo|anexo|outros?|download|baixar|visualizar|ver|abrir|pdf)?\s*$/;
const RE_ARQ_MATR = /matr|inteiro.?teor|certid.{0,12}(onus|imovel|imobili)|(^|[^a-z])rgi([^a-z]|$)/;
const RE_ARQ_OUTRO = /avalia|venal|laudo|planilha|debito|edital|iptu|condom|penhora|decis/;

/** O texto (rótulo, nome) diz que é matrícula? */
export function nomeEhMatricula(nome) {
  const n = sem(nome);
  if (!n) return false;
  const sim = RE_MATR.test(n) || RE_RI_NUM.test(n) || (RE_CERTIDAO.test(n) && !RE_CERTIDAO_OUTRA.test(n));
  if (!sim) return false;
  return !(/edital/.test(n) && !/(^|[^a-z])rgi([^a-z]|$)|matr/.test(n));
}

/** Nome do arquivo na URL, decodificado e sem acento ("1._Matr%C3%ADcula_x.pdf" → "1._matricula_x.pdf"). */
export function arquivoDaUrl(url) {
  const ult = String(url || '').split('#')[0].split('?')[0].split('/').pop() || '';
  let dec = ult;
  try { dec = decodeURIComponent(ult); } catch { /* % solto no nome: fica o cru */ }
  return sem(dec);
}

/** Anexo é matrícula pelo nome ou, quando o nome é genérico ("Documento", "arquivo"), pelo nome do arquivo. */
export function anexoEhMatricula(nome, url) {
  if (nomeEhMatricula(nome)) return true;
  const n = sem(nome);
  if (!RE_NOME_GENERICO.test(n) && !/^https?:\/\//.test(n)) return false;
  const arq = arquivoDaUrl(url);
  return /\.(pdf|docx?)$/.test(arq) && RE_ARQ_MATR.test(arq) && !RE_ARQ_OUTRO.test(arq);
}
