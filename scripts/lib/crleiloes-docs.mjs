/**
 * CRLEILOES (24/12): a ficha do lote só liga duas páginas de lista — "Edital e Informações" (/cabecalho/arquivos/N, do leilão) e
 * "Ver arquivos do lote" (/bens/arquivos/N/1). O PDF está dentro delas; o coletor gravava o endereço da lista como edital e os
 * sete imóveis ficavam sem documento com edital e matrícula no site.
 */
import { montarDocumentos } from './docs-do-lote.mjs';

const texto = (h) => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

export const paginasDeArquivos = (html, base) =>
  [...new Set([...String(html || '').matchAll(/href=["'](\/(?:bens|cabecalho)\/arquivos\/\d+(?:\/\d+)?)["']/gi)].map((m) => new URL(m[1], base).href))];

/** Arquivos de uma lista. O do leilão é o edital ("Ver Arquivo", sem nome); no lote de imóvel, "Certidão atualizada" é a da matrícula. */
export function arquivosDaLista(html, { imovel = true } = {}) {
  return [...String(html || '').matchAll(/<a[^>]+href="(https?:\/\/[^"]*\/arquivos_(leilao|bem)\/[^"]+\.(?:pdf|docx?))"[^>]*>([\s\S]*?)<\/a>/gi)].map(([, url, onde, rotulo]) => {
    let nome = texto(rotulo);
    if (/^(?:ver|baixar|abrir)?\s*(?:arquivo)?$/i.test(nome)) nome = onde.toLowerCase() === 'leilao' ? 'Edital' : '';
    if (imovel && /^certid[ãa]o(?:\s+atualizada)?$/i.test(nome)) nome = 'Certidão de matrícula';
    return { url, nome };
  });
}

export const documentosDaCR = (listas, opts) => montarDocumentos((listas || []).flatMap((h) => arquivosDaLista(h, opts)));
