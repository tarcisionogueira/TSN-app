/**
 * FONTE (config) — MERCADO BOM VALOR (mercado.bomvalor.com.br): vitrine das redes da plataforma Bom Valor/Vlance
 * (bancos via Reverts, Resale, varas via Bomvalor Judicial, sites exclusivos de leiloeiro como América, Muniz, Mult e
 * Paulo Tolentino). Pedido do dono em 17/12. HTML do servidor, sem anti-bot → fetch direto, grátis (semBD no wrapper).
 * Parser puro em lib/mercadobomvalor-parse.mjs; teste em scripts/testes/mercadobomvalor-parse.mjs.
 *
 * Duas exclusões para não criar gêmeo: espelho do Comprei (fonte COMPREI) e lote que GLOBOLEILOES/EMILIOMATOS já
 * trazem pelo mesmo ID MBV (o wrapper carrega esses IDs antes de rodar). Ver o cabeçalho do parser.
 */
import { TENANTS, extrairUrlsDeLote, extrairUrlsDeEvento, idDaUrl, urlCandidata, parseDetalhe, montarRow, checarQualidade } from '../../mercadobomvalor-parse.mjs';

export const TENANTS_POR_CHAVE = TENANTS;

export default {
  chave: 'mercadobomvalor',
  fetch: 'fetch',
  catalogo: '/busca/segmento/imoveis?perPage=100',
  paginaParam: 'page',
  // 447 imóveis em 17/12 = 5 páginas de 100. "Ver mais" é script (sem link de próxima): a leitura para na página que
  // não traz lote novo. Teto folgado para o crescimento; grátis.
  maxPages: 12,
  // ~235 candidatos depois das exclusões; o detalhe tem 150–700 KB e o servidor engasga com rajada (17/12: 100
  // pedidos simultâneos = 100 timeouts; um por vez com pausa responde). Releitura em ondas pelo motor.
  maxRefresh: 60,
  tenants: Object.values(TENANTS),
  parse: { extrairUrlsDeLote, extrairUrlsDeEvento, idDaUrl, urlCandidata, parseDetalhe, montarRow, checarQualidade },
  conhecimento: {
    plataforma: 'Bom Valor / Vlance (Laravel + Vue), lote com JSON `sharedData.lote`', acesso: 'fetch-direto', custo: 'gratis', anti_bot: 'nenhum',
    enumeracao: '/busca/segmento/imoveis?perPage=100&page=N → /imoveis/<categoria>/<slug>-<ID>',
    url_lote: '/imoveis/<categoria>/<slug>-<ID>', scraper: 'scraper-mercadobomvalor.mjs',
  },
};
