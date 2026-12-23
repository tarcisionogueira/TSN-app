/** FONTE (config) — GRUPO LANCE, só VEÍCULOS (23/12). Os imóveis seguem no scraper-puppeteer. Parser: lib/grupolance-veiculo.mjs. */
import { TENANTS, CATALOGO, extrairUrlsDeLote, idDaUrl, parseDetalhe, montarRow, checarQualidade } from '../../grupolance-veiculo.mjs';

export default {
  chave: 'grupolance', fetch: 'fetch', catalogo: CATALOGO, paginaParam: 'pagina', maxPages: 10,
  tenants: Object.values(TENANTS),
  parse: { extrairUrlsDeLote, idDaUrl, parseDetalhe, montarRow, checarQualidade },
  veiculos: { catalogo: CATALOGO, paginaParam: 'pagina', maxPages: 10, complemento: () => ({}) },
};
