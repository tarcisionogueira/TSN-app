/**
 * FONTE (config) — MERCADO BOM VALOR (mercado.bomvalor.com.br): vitrine das redes da plataforma Bom Valor/Vlance
 * (bancos via Reverts, Resale, varas via Bomvalor Judicial, sites exclusivos de leiloeiro como América, Muniz, Mult e
 * Paulo Tolentino). Pedido do dono em 17/12. HTML do servidor, sem anti-bot → fetch direto, grátis (semBD no wrapper).
 * Parser puro em lib/mercadobomvalor-parse.mjs; teste em scripts/testes/mercadobomvalor-parse.mjs.
 *
 * Duas exclusões para não criar gêmeo: espelho do Comprei (fonte COMPREI) e lote que GLOBOLEILOES/EMILIOMATOS já
 * trazem pelo mesmo ID MBV (o wrapper carrega esses IDs antes de rodar). Ver o cabeçalho do parser.
 */
import { complementoGenerico } from '../../veiculo-do-lote.mjs';
import { TENANTS, CATALOGO, CATALOGO_VEICULOS, definirIdsJaColetados, parseDetalheVeiculo, extrairUrlsDeLote, proximaPagina, totalDoCatalogo, idDaUrl, urlCandidata, parseDetalhe, montarRow, checarQualidade } from '../../mercadobomvalor-parse.mjs';

export const TENANTS_POR_CHAVE = TENANTS;

export default {
  chave: 'mercadobomvalor',
  // VEÍCULOS (23/12): a mesma API, segmento próprio; a lista vem inteira (9 em 23/12, nenhum em outra fonte).
  veiculos: {
    catalogo: CATALOGO_VEICULOS, maxPages: 5, listaCompleta: true, urlCandidata,
    parseDetalhe: parseDetalheVeiculo,
    // O título e o local já saem do JSON do lote; do genérico só interessa a ficha (sinal de pátio/devedor).
    complemento: (html) => ({ ficha: complementoGenerico(html).ficha }),
    // Mesmo lote no site do Emílio Matos (evento em rede, mesmo ID): fica o de lá. Falha na leitura = não roda.
    async antes(supabase) {
      const { data, error } = await supabase.from('veiculos_leilao').select('link_lote')
        .eq('fonte', 'EMILIOMATOS').eq('ativo', true).gte('data_leilao', new Date().toISOString()).limit(1000);
      if (error) throw new Error(`não consegui ler os veículos do Emílio Matos (${error.message}) — gravaria repetido`);
      definirIdsJaColetados(data.map((r) => idDaUrl(r.link_lote)).filter(Boolean));
    },
  },
  fetch: 'fetch',
  catalogo: CATALOGO,
  // 450 imóveis em 23/12 = 5 páginas de 100, seguidas pelo cursor da API. Teto folgado para o crescimento; grátis.
  maxPages: 12,
  // ~235 candidatos depois das exclusões; o detalhe tem 150–700 KB e o servidor engasga com rajada (17/12: 100
  // pedidos simultâneos = 100 timeouts; um por vez com pausa responde). Releitura em ondas pelo motor.
  maxRefresh: 60,
  tenants: Object.values(TENANTS),
  parse: { extrairUrlsDeLote, proximaPagina, totalDoCatalogo, idDaUrl, urlCandidata, parseDetalhe, montarRow, checarQualidade },
  conhecimento: {
    plataforma: 'Bom Valor / Vlance (busca Nuxt com API JSON; lote Laravel), lote com JSON `sharedData.lote`', acesso: 'fetch-direto', custo: 'gratis', anti_bot: 'nenhum',
    enumeracao: '/api/search/lots?segment=imoveis&limit=100 (+cursor) → /imoveis/<categoria>/<slug>-<ID>',
    url_lote: '/imoveis/<categoria>/<slug>-<ID>', scraper: 'scraper-mercadobomvalor.mjs',
  },
};
