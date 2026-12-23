/**
 * Rótulo e identidade dos documentos da plataforma do Pecini (PECINI · PW · SUBLIME) — 23/12.
 *
 * PW: o nome do documento fica no texto do <li>, ANTES dos links, e o link só diz "Visualizar"/"Baixar":
 *   <li class="dg-lote-documentos-downloads__item">Edital do Leilão <a href="…/previewleilao/650/<uuid>.pdf">Visualizar</a>
 *                                                                   <a href="…/downloadleilao/650/<uuid>.pdf">Baixar</a></li>
 * O coletor lia só o texto do link: 583 de 583 lotes com o PDF do edital gravado como tipo "anexo" (0% de edital).
 */
import { decodificarEntidades } from '../../api/_texto-imovel.js';

const limpo = (h) => decodificarEntidades(String(h || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const RE_GENERICO = /^(?:(?:visualizar|ver|abrir|baixar|download|link|clique aqui|arquivo|pdf)\s*)*$/i;

/** Rótulo do documento cujo <a> começa em `indice`. Link genérico → texto do <li> antes do 1º link; sem <li>, o do link. */
export function rotuloDoDocumento(html, indice, textoDoLink) {
  const doLink = limpo(textoDoLink);
  if (!RE_GENERICO.test(doLink)) return doLink;
  const antes = String(html).slice(Math.max(0, indice - 3000), indice);
  const ini = antes.search(/<li\b(?![\s\S]*<li\b)/i);
  if (ini < 0 || /<\/li>/i.test(antes.slice(ini))) return doLink;
  const doItem = limpo(antes.slice(ini).split(/<a\b/i)[0]);
  return doItem && doItem.length <= 80 && !RE_GENERICO.test(doItem) ? doItem : doLink;
}

/** O mesmo arquivo servido por /preview…/ e /download…/ é um documento só. */
export function chaveDoDocumento(url) {
  return String(url || '').replace(/[?#].*$/, '').replace(/\/(?:preview|download)([a-z]*)\//i, '/$1/').toLowerCase();
}
