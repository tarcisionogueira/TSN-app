/**
 * Descrição do card clássico do "Gestão de Leilões" (lancenoleilao, granado, extrajust…) — 23/12.
 *
 * O coletor só entendia o bloco da CAIXA ("… - DESCRIÇÃO: … - VALOR DE AVALIAÇÃO"). Os lotes do Banco do Brasil no
 * lancenoleilao escrevem "ID74335 CIDADE (UF) Descrição legal: Imóvel Urbano: …" no mesmo lugar do card, sem o rótulo:
 * 142 lotes ativos com descrição nula e o texto inteiro na página que já é lida.
 */
import { decodificarEntidades } from '../../api/_texto-imovel.js';

export function descricaoDoCard(html) {
  const m = String(html || '').match(/<div class="lote-descricao">\s*<p[^>]*>([\s\S]*?)<\/p>/i);
  if (!m) return null;
  const txt = decodificarEntidades(m[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{2,}/g, '\n').trim();
  return txt.length >= 40 ? txt.slice(0, 8000) : null;
}
