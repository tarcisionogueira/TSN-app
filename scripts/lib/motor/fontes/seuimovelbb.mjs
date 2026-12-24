/**
 * FONTE (config) — SEU IMÓVEL BB (24/12): portal oficial dos imóveis do Banco do Brasil, venda direta. Transporte em
 * motor/fetch-seuimovelbb.mjs; parser em lib/seuimovelbb-parse.mjs. Só via grátis. O que a GESTAOLEILOES já traz pelo
 * site da operadora (Lance no Leilão) é descartado como repetido.
 */
import { TENANTS, extrairUrlsDeLote, totalDoCatalogo, idDaUrl, parseDetalhe, montarRow, checarQualidade } from '../../seuimovelbb-parse.mjs';
import { criarMotorSeuImovelBB } from '../fetch-seuimovelbb.mjs';

export const TENANTS_POR_CHAVE = TENANTS;

export default {
  chave: 'seuimovelbb',
  criarMotor: criarMotorSeuImovelBB,
  catalogo: '/catalogo',
  paginaParam: 'pagina',
  maxPages: 1, // o transporte já junta as páginas
  maxRefresh: 60,
  tenants: Object.values(TENANTS),
  parse: { extrairUrlsDeLote, totalDoCatalogo, idDaUrl, parseDetalhe, montarRow, checarQualidade },
  conhecimento: {
    plataforma: 'Própria do Banco do Brasil (PHP); venda operada pelo Escritório de Leilões', acesso: 'fetch-direto', custo: 'gratis', anti_bot: 'nenhum visto (24/12)',
    enumeracao: 'GET /catalogo (sessão) → POST /catalogo pagina=N (JSON, 50 por página) → /imovel/id/<id> → página da operadora (PDFs)',
    url_lote: '/imovel/id/<id>', scraper: 'scraper-seuimovelbb.mjs',
  },
};
