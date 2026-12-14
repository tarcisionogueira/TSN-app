/**
 * FONTE (config) — família "Sua Plataforma de Leilão" (Degrau), tema MGL: Fernando, Jonas e Lucas Leiloeiro (MG).
 *
 * 14/12: a enumeração é a API de BUSCA do próprio site (`POST /apiplugin/GetBusca/0/1/0`, ver lib/mgl-api.mjs), que
 * traz o catálogo inteiro numa chamada com valor, praças, cidade e fotos de cada lote. O feed `/sitemap.xml` (de 21/10)
 * passou a responder 204 vazio nos três e a coleta falhava toda semana desde 02/11. Sem Firecrawl: curl sem
 * User-Agent (o Cloudflare barra o `fetch` do Node pelo TLS) e, se falhar, o banco (pg_net). Documentos (edital,
 * matrícula) vêm da página do lote, que o servidor entrega pronta nessa parte, em `enriquecerProntos`.
 * Medido em 14/12: 347 imóveis abertos (Fernando 300, Jonas 22, Lucas 25) e ~600 veículos — a coleta antiga via ~25
 * por site, 1 crédito Firecrawl cada.
 */
import { TENANTS, idDaUrl, parseDetalhe, checarQualidade } from '../../mgl-parse.mjs';
import { CAMINHO_BUSCA, criarMotorMgl, urlsDeImovel, detsDeImovel, urlsDeVeiculo, detsDeVeiculo, documentosDosProntos, montarRowApi } from '../../mgl-api.mjs';

export const TENANTS_POR_CHAVE = TENANTS;

// A busca devolve null quando a resposta não é a da API (aí o motor conta "0 enumerados" e o porquê vai no via).
const soMapa = (m) => m || new Map();
const tenantsApi = Object.values(TENANTS).map((t) => ({ ...t, catalogo: CAMINHO_BUSCA }));

export default {
  chave: 'mgl',
  criarMotor: () => criarMotorMgl(),
  catalogo: CAMINHO_BUSCA,
  paginaParam: 'page',
  maxPages: 1,
  tenants: tenantsApi,
  parse: {
    extrairUrlsDeLote: (txt, base) => soMapa(urlsDeImovel(txt, base)),
    detalhesDoCatalogo: detsDeImovel,
    idDaUrl, parseDetalhe, checarQualidade,
    montarRow: (url, det, tenant) => montarRowApi(url, det, tenant, idDaUrl(url)),
  },
  // Documentos de cada imóvel pela página do lote (o valor e a data já vieram da busca).
  enriquecerProntos: (prontos) => documentosDosProntos(prontos),
  // VEÍCULOS: a mesma busca, filtrada pelo ícone de veículo. A lista vem inteira (a busca recusa resposta menor que o
  // total que o site declara), então a varredura de quem saiu do site pode rodar.
  veiculos: {
    catalogo: CAMINHO_BUSCA, maxPages: 1, listaCompleta: true,
    extrairUrlsDeLote: (txt, base) => soMapa(urlsDeVeiculo(txt, base)),
    detalhesDoCatalogo: detsDeVeiculo,
    tenants: tenantsApi,
  },
  conhecimento: {
    plataforma: 'Sua Plataforma de Leilão (Degrau) — tema MGL', acesso: 'curl sem User-Agent / pg_net (sem custo)',
    custo: 'zero (curl ou banco)', anti_bot: 'cloudflare barra o fetch do Node (TLS); IIS dá 400 a UA de navegador vindo de datacenter',
    enumeracao: 'POST /apiplugin/GetBusca/0/1/0 com QtdPorPagina alto — catálogo inteiro numa chamada',
    url_lote: '/lote/<slug>/<id>/',
    scraper: 'scraper-mgl.mjs',
  },
};
