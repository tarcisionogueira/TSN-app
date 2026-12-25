/**
 * FONTE (config) — SITES PRÓPRIOS DE LEILOEIRO (24/12): Grupo Carvalho, Leilões Freire, Celso Cunha, Rossi, Mayco Santos, Arremate, Daux e Leiloeiro Público.
 * Um arquivo só porque cada site é pequeno; cada leiloeiro continua sendo a sua própria `fonte` (saúde e baseline).
 * Fetch direto, grátis. Parser puro em lib/sites-proprios-parse.mjs; teste em scripts/testes/sites-proprios.mjs.
 */
import { criarMotorFetch } from '../fetch-fonte.mjs';
import {
  TENANTS, TENANTS_IMOVEIS, TENANTS_VEICULOS, extrairUrlsDeEvento, extrairUrlsDeLote, detalhesDoCatalogo, candidataVeiculo, idDaUrl,
  parseDetalhe, parseDetalheVeiculo, montarRow, montarRowVeiculo, checarQualidade, eventoCelso, dataEventoCelso, comDataDoEvento,
} from '../../sites-proprios-parse.mjs';

import { montarDocumentos, docsDoHtml } from '../../docs-do-lote.mjs';

export const TENANTS_POR_CHAVE = TENANTS;

/** A página do lote da Favareto vem vazia e busca a ficha neste endereço público; o pedido é o mesmo que ela faz. */
async function fichaFavareto(url) {
  const [, leilao, ordem] = String(url).match(/\/lance\/(\d+)\/(\d+)/);
  await new Promise((ok) => setTimeout(ok, 300)); // pedidos em rajada voltam sem ficha (24/12: 79 de 127)
  try {
    const r = await fetch('https://www.favaretoleiloes.com.br/classes/json_lance.php', { method: 'POST', signal: AbortSignal.timeout(20000),
      headers: { 'User-Agent': 'Mozilla/5.0 (BidPro Brasil; +https://bidprobrasil.com.br)', 'Content-Type': 'application/x-www-form-urlencoded' }, body: `leilao=${leilao}&ordem=${ordem}` });
    return r.ok ? { html: await r.text(), via: 'gratis' } : { html: null, via: `HTTP ${r.status}` };
  } catch (e) { return { html: null, via: String(e?.message || e).slice(0, 80) }; }
}

/** A lista do Leiloeiro Público é JSON: a agenda diz quais leilões estão abertos e cada categoria traz os lotes. Parte que não abre derruba a lista inteira. */
async function listaDoPublico(url) {
  const API = 'https://api-lances.leiloeiropublico.com.br', categorias = /Ve%C3%ADculos/.test(url) ? [1, 14, 21, 30] : [2];
  try {
    const [leiloes, ...lotes] = await Promise.all(['/leilao/agenda/ativos/todos', ...categorias.map((c) => `/sublotes/categoria/${c}`)].map(async (p) => {
      const r = await fetch(API + p, { signal: AbortSignal.timeout(40000), headers: { 'User-Agent': 'Mozilla/5.0 (BidPro Brasil; +https://bidprobrasil.com.br)', Accept: 'application/json' } });
      const j = r.ok ? await r.json() : null;
      if (!Array.isArray(j)) throw new Error(`${p}: HTTP ${r.status}, sem lista`);
      return j;
    }));
    return { html: JSON.stringify({ leiloes, lotes: lotes.flat() }), via: 'gratis' };
  } catch (e) { return { html: null, via: String(e?.message || e).slice(0, 80) }; }
}

/** O feed do Mayco só traz o edital; matrícula e demais arquivos estão na página do lote (24/12). */
async function documentosDoMayco(prontos, tenant) {
  if (tenant.fonte !== 'MAYCOSANTOS') return null;
  const m = criarMotorFetch('sitesproprios'); let n = 0;
  for (const row of prontos) {
    const r = await m.fetchFonte(row.url_lote, { semBD: true });
    if (!r?.html) { console.warn(`documentos de ${row.fonte_id}: ${r?.via || 'sem resposta'}`); continue; }
    const d = montarDocumentos(docsDoHtml(r.html).map((x) => ({ ...x, url: new URL(x.url, row.url_lote).href })));
    Object.assign(row, { anexos: d.anexos, link_matricula: d.link_matricula || row.link_matricula || null, link_edital: d.link_edital || row.link_edital }); n += d.anexos.length;
  }
  return `${n} documento(s) lidos na página dos lotes`;
}

/** A Rossi pagina pelo caminho (/leilao/detalhe/<id>/2), não por ?page=2. */
function criarMotor() {
  const m = criarMotorFetch('sitesproprios');
  return { ...m, async fetchFonte(url, o) {
    if (/favaretoleiloes\.com\.br\/lance\//.test(url)) return fichaFavareto(url);
    if (/leiloeiropublico\.com\.br\/ResultadoPesquisaCategoria/.test(url)) return listaDoPublico(url);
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
  ...base, tenants: TENANTS_IMOVEIS, enriquecerProntos: documentosDoMayco,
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
