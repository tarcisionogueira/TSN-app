/**
 * FONTE (config) — SITES PRÓPRIOS DE LEILOEIRO (24/12): Grupo Carvalho, Leilões Freire, Celso Cunha, Rossi, Mayco Santos, Arremate e Daux.
 * Um arquivo só porque cada site é pequeno; cada leiloeiro continua sendo a sua própria `fonte` (saúde e baseline).
 * Fetch direto, grátis. Parser puro em lib/sites-proprios-parse.mjs; teste em scripts/testes/sites-proprios.mjs.
 */
import { criarMotorFetch } from '../fetch-fonte.mjs';
import {
  TENANTS, TENANTS_IMOVEIS, TENANTS_VEICULOS, extrairUrlsDeEvento, extrairUrlsDeLote, detalhesDoCatalogo, candidataVeiculo, idDaUrl,
  parseDetalhe, parseDetalheVeiculo, montarRow, montarRowVeiculo, checarQualidade, eventoCelso, dataEventoCelso, comDataDoEvento,
} from '../../sites-proprios-parse.mjs';

export const TENANTS_POR_CHAVE = TENANTS;

/** A Rossi pagina pelo caminho (/leilao/detalhe/<id>/2), não por ?page=2. */
function criarMotor() {
  const m = criarMotorFetch('sitesproprios');
  return { ...m, async fetchFonte(url, o) {
    const r = await m.fetchFonte(String(url).replace(/(rossileiloes\.com\.br\/leilao\/detalhe\/\d+)\?page=(\d+)$/, '$1/$2?flow=1').split('#')[0], o);
    // A Valero escreve o link da próxima página como "page&#x3D;2": sem decodificar, o motor não vê que há mais.
    return r?.html && /valeroleiloes\.com\.br\/leiloes\?/.test(url) ? { ...r, html: r.html.replace(/&#x3D;/g, '=') } : r;
  } };
}

const conhecimento = {
  plataforma: 'Próprias (Next.js, Laravel, PHP)', acesso: 'fetch-direto', custo: 'gratis', anti_bot: 'nenhum',
  enumeracao: 'catálogo de leilões → leilão → lotes (Grupo Carvalho e Mayco: lotes prontos no JSON)', url_lote: '/lote/…', scraper: 'scraper-sitesproprios.mjs',
};
const base = { chave: 'sitesproprios', fetch: 'fetch', criarMotor, catalogo: '/', paginaParam: 'page', eventosEmTodasPaginas: true, maxPages: 1, maxPagesEvento: 12, maxEventos: 60, maxRefresh: 60, conhecimento };

export default {
  ...base, tenants: TENANTS_IMOVEIS,
  parse: { extrairUrlsDeEvento, extrairUrlsDeLote, detalhesDoCatalogo, idDaUrl, parseDetalhe, montarRow, checarQualidade },
};

// A página do lote da Celso Cunha não traz a data: ela está na do leilão, aberta uma vez por rodada.
const datas = new Map();
async function detalheVeiculo(html, url, opts) {
  const det = parseDetalheVeiculo(html, url, opts);
  const ev = det && eventoCelso(html);
  if (!ev) return det;
  if (!datas.has(ev)) datas.set(ev, dataEventoCelso((await opts.fetchFonte(ev, { semBD: true }))?.html));
  return comDataDoEvento(det, datas.get(ev));
}

/** Veículos: outros leiloeiros, a galeria inteira na linha e o título do cartão decidindo o que abrir. */
export const veiculos = {
  ...base, tenants: TENANTS_VEICULOS,
  parse: { extrairUrlsDeEvento, extrairUrlsDeLote, detalhesDoCatalogo, idDaUrl, parseDetalhe, montarRow: montarRowVeiculo, checarQualidade },
  veiculos: { catalogo: '/', maxPages: 1, maxPagesEvento: 12, urlCandidata: candidataVeiculo, parseDetalhe: detalheVeiculo, complemento: () => ({}) },
};
