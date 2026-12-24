/**
 * FONTE (config) — PLATAFORMA LEILOAR (1º tenant: leiloesuberlandia.com.br). Enumeração em DOIS
 * NÍVEIS: home /externo/ → leilões /externo/leilao/<id> → lotes /externo/lote/<id>/<slug>.
 * HTML estático, sem Cloudflare neste tenant (recon 28/09 pelo servidor do banco — datacenter
 * respondeu 200 em todas as rotas). Grátis: o wrapper roda com `semBD` (nunca cai no pago).
 * Parser puro em lib/leiloar-parse.mjs; teste em scripts/testes/leiloar-parse.mjs.
 *
 * 25/10 (#356): + os tenants do 2º template (Bootstrap "responsivo") — Nasar (CE; 28 imóveis de venda direta
 * da Porto Seguro em 9 cidades), Rodrigo (DF), Marques Barreto (DF), Lucas Ignacio e Moacira (DF, na RAIZ do
 * domínio: `catalogo: '/'`) — e o IPC (MS, 1º template com endereço no LOCAL). Todos grátis, sem Bright Data.
 * Fora (recon 24-25/10): brasilialeiloes (só leilão de TESTE), curiau (só veículos — UNIFAP), salgueiro (home sem
 * leilão) e tenorio (só veículos/DETRAN; leilão 894 "em elaboração").
 */
import { criarMotorFetch } from '../fetch-fonte.mjs';
import { leiloarDetalhe, limparNome } from '../../veiculos-menores.mjs';
import { slugPareceVeiculo } from '../../veiculo-do-lote.mjs';
import {
  TENANTS, extrairUrlsDeEvento, extrairUrlsDeLote, idDaUrl, parseDetalhe, montarRow, checarQualidade,
  temPaginaDoLeilao, titulosDosCartoes,
} from '../../leiloar-parse.mjs';

export const TENANTS_POR_CHAVE = TENANTS;

/**
 * A plataforma pagina o leilão pelo caminho (/leilao/27/2), não por ?page=2. O motor continua pedindo ?page=N; aqui o pedido vira
 * o caminho — e só sai se a página anterior tem o link (leilão de uma página não custa pedido a mais). O link vira um "?page=N"
 * no fim do HTML para o motor saber que há próxima e acusar lista cortada se ela não abrir.
 */
export function comPaginasDoLeilao(m) {
  const temMais = new Set();
  return { ...m, async fetchFonte(url, o) {
    const [, leilao, pag = '1'] = String(url).match(/^(.*\/leilao\/\d+)(?:\?page=(\d+))?$/) || [];
    if (!leilao) return m.fetchFonte(url, o);
    const n = Number(pag);
    if (n > 1 && !temMais.has(`${leilao}|${n}`)) return { html: null, via: 'fim das páginas' };
    const r = await m.fetchFonte(n > 1 ? `${leilao}/${n}` : leilao, o);
    if (!r?.html || !temPaginaDoLeilao(r.html, leilao, n + 1)) return r;
    temMais.add(`${leilao}|${n + 1}`);
    return { ...r, html: `${r.html}<!-- ?page=${n + 1} -->` };
  } };
}

const TITULOS = new Map();
function lotesComTitulo(html, base) {
  for (const [u, t] of titulosDosCartoes(html, base)) TITULOS.set(u, t);
  return extrairUrlsDeLote(html, base);
}
const fichaVeiculo = leiloarDetalhe(parseDetalhe);
// Frota vendida pelo próprio órgão ("1º Leilão Público – Veículos e Maquinários do DER/DF"): não há devedor. É a frase que
// `classificarPatio` reconhece, e só sai com o nome do leilão provando o órgão.
const RE_ORGAO = /^\s*(?:\d+\s*º\s*)?leil[ãa]o p[úu]blico\b[^.]*?\bd[aoe]\s+((?:DER|DNIT|DETRAN|DAER|Prefeitura|Munic[íi]pio)\b[^.]*)\./i;
export function detalheVeiculo(html, url, opts) {
  const det = fichaVeiculo(html, url, opts);
  if (!det) return det;
  const cartao = /\/lote\/\d+$/.test(url) ? TITULOS.get(url) : null;
  if (cartao) det.titulo = limparNome(cartao.replace(/^ve[íi]culo policial\s+/i, '').replace(/\s+[A-Z]{3}-?\d[A-Z\d]\d{2}\s*$/, '')) || det.titulo;
  const orgao = (String(det.descricao || '').match(RE_ORGAO) || [])[1];
  return orgao ? { ...det, modalidade: 'extrajudicial', descricao: `${det.descricao}. Comitente: órgão público (${orgao.trim()})` } : det;
}
/** Endereço com nome decide pelo nome; endereço só com número, pelo título do cartão. */
export const candidataVeiculo = (u) => slugPareceVeiculo(u) || (/\/lote\/\d+$/.test(u) && slugPareceVeiculo(TITULOS.get(u) || ''));

export default {
  chave: 'leiloar',
  fetch: 'fetch',
  criarMotor: () => comPaginasDoLeilao(criarMotorFetch('leiloar')),
  catalogo: '/externo/',
  paginaParam: 'page',
  maxPages: 1,
  maxEventos: 40, // 06/11: 25 cortava a CENTRALSUL (30 eventos); grátis
  // ~60 imóveis somando os 7 tenants (25/10): a releitura cobre o acervo todo dia.
  maxRefresh: 80,
  maxPagesEvento: 12,
  tenants: Object.values(TENANTS),
  // VEÍCULOS (23/12, pendência 798).
  // Tenant na raiz do domínio tem o catálogo em '/': sem isto o coletor buscava /externo/ e dava "falhou" em 10 deles.
  veiculos: { catalogo: '/externo/', tenants: Object.values(TENANTS).map((t) => ({ ...t, catalogoVeiculos: t.catalogo || '/externo/' })), maxPages: 1, extrairUrlsDeLote: lotesComTitulo, urlCandidata: candidataVeiculo, parseDetalhe: detalheVeiculo },
  parse: { extrairUrlsDeEvento, extrairUrlsDeLote, idDaUrl, parseDetalhe, montarRow, checarQualidade },
  conhecimento: {
    plataforma: 'Plataforma Leiloar (CakePHP, HTML estático) — 2 templates: l-cabecalho e Bootstrap responsivo', acesso: 'fetch-direto', custo: 'gratis',
    anti_bot: 'nenhum (neste tenant; crleiloes, mesma plataforma, tem Cloudflare)',
    enumeracao: '/externo/ (ou / na raiz) → leilao/<id> (2 níveis); teste/simulador fora', url_lote: '[/externo]/lote/<id>/<slug-com-cidade>',
    scraper: 'scraper-leiloar.mjs',
  },
};
