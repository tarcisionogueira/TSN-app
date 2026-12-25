/**
 * FONTE (config) — ROCHALEILOES (rochaleiloes.com.br). Fonte `dom`, sem Cloudflare (recon
 * 07/09). Catálogo confirmado real em /imoveis?page=N (página 2 trouxe lotes diferentes da
 * 1ª). Parser puro em lib/rocha-parse.mjs.
 */
import {
  TENANTS, extrairUrlsDeLote, idDaUrl, parseDetalhe, documentosDaRocha, situacaoDaRocha, montarRow, checarQualidade,
} from '../../rocha-parse.mjs';

export const TENANTS_POR_CHAVE = TENANTS;

// A tela montada perde o nome dos arquivos e o edital (24/12): a página crua, um acesso direto e grátis, traz os dois.
export async function detalheComDocumentos(html, url, opts = {}) {
  const det = parseDetalhe(html, url);
  if (!det || det.retirado) return det;
  try {
    const r = await (opts.fetchImpl || fetch)(url, { signal: AbortSignal.timeout(30000), headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' } });
    if (!r.ok) { console.warn(`[rocha] documentos ${url}: HTTP ${r.status} — segue com os links da tela`); return det; }
    const cru = await r.text(), sit = situacaoDaRocha(cru);
    return { ...det, ...(documentosDaRocha(cru) || {}), ...sit, encerrado: det.encerrado || sit.retirado || sit.suspenso };
  } catch (e) { console.warn(`[rocha] documentos ${url}: ${e.message} — segue com os links da tela`); return det; }
}

export default {
  chave: 'rocha',
  fetch: 'dom',
  dom: { esperaMs: 3000 },
  catalogo: '/imoveis',
  paginaParam: 'page',
  maxPages: 6,
  tenants: Object.values(TENANTS),
  parse: { extrairUrlsDeLote, idDaUrl, parseDetalhe: detalheComDocumentos, montarRow, checarQualidade },
  conhecimento: {
    plataforma: 'Própria', acesso: 'dom-puppeteer', custo: 'gratis', anti_bot: 'nenhum',
    enumeracao: '/imoveis?page=N (confirmado real)',
    url_lote: '/lote/<ID>', scraper: 'scraper-rocha.mjs',
  },
};
