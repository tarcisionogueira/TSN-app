/**
 * FONTE (config) — SUPORTE "CLÁSSICO" (Symfony + jQuery, `/categoria/<Tipo>`; 26/10). Simões, VJ e Marco Aurélio —
 * cada um a SUA fonte (o sweep do motor é por `fonte`). O card da vitrine é o dado (`detalhesDoCatalogo`): o motor não
 * abre página de lote. Parser puro em lib/suporte-classico-parse.mjs.
 */
import * as P from '../../suporte-classico-parse.mjs';

// 24/12: o card não traz documento; a página do lote traz o edital e os arquivos do bem. Falha de leitura = segue sem.
async function documentos(row, url) {
  let html;
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }, signal: AbortSignal.timeout(25000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    html = await r.text();
  } catch (e) { console.log(`⚠️ [suporteclassico] documentos não lidos em ${url}: ${String(e?.message || e).slice(0, 80)}`); return false; }
  const d = P.documentosDaPagina(html, `${row.titulo || ''} ${row.descricao || ''}`);
  if (d.anexos.length) row.anexos = d.anexos;
  if (d.link_edital) row.link_edital = d.link_edital;
  if (d.link_matricula) row.link_matricula = d.link_matricula;
  return d.anexos.length > 0;
}
async function enriquecer(prontos) {
  let n = 0;
  for (const row of prontos) if (await documentos(row, row.url_lote)) n++;
  return `documentos em ${n} de ${prontos.length} lotes`;
}

export default {
  chave: 'suporteclassico',
  fetch: 'fetch',
  catalogo: '/categoria/Im%C3%B3veis',
  paginaParam: 'page',
  maxPages: 5,
  maxRefresh: 40,
  tenants: Object.values(P.TENANTS),
  enriquecerProntos: enriquecer,
  veiculos: { catalogo: '/categoria/Ve%C3%ADculos', maxPages: 5, completarDet: documentos },
  parse: {
    extrairUrlsDeLote: P.extrairUrlsDeLote, totalDoCatalogo: (h) => P.totalDaCategoria(h, 'Im'), detalhesDoCatalogo: P.detalhesDoCatalogo, idDaUrl: P.idDaUrl,
    parseDetalhe: P.parseDetalhe, montarRow: P.montarRow, checarQualidade: P.checarQualidade,
  },
  conhecimento: {
    plataforma: 'Suporte Leilões — front clássico (Symfony, /build/*.js, SL_API api.suporteleiloes.com)',
    acesso: 'fetch-direto (banco de reserva)', custo: 'gratis', anti_bot: 'nenhum',
    enumeracao: '/categoria/Imóveis (cards div.lote com praças e lance)', url_lote: '/lote/<id>/<slug> (não lida: o card basta)',
    scraper: 'scraper-suportenext.mjs',
  },
};
