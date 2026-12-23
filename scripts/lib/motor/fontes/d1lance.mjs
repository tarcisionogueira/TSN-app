/**
 * FONTE (config) — D1 LANCE LEILÕES (d1lance.com.br, leiloeiro José Roberto Neves Amorim; SP/MT, TJSP/TJRJ e bancos).
 * Plataforma própria (Laravel + Livewire), server-rendered com o estado dos componentes em `wire:initial-data`, sem
 * anti-bot → fetch direto, grátis. `/navegar-pelo-mapa?tipo_filtro=imoveis` lista TODOS os imóveis numa página só
 * (115 em 30/10; `?page` é ignorado). Parser puro em lib/d1lance-parse.mjs; teste em scripts/testes/d1lance-parse.mjs.
 */
import { CATALOGO_VEICULOS, parseDetalheVeiculo, TENANTS, CATALOGO, extrairUrlsDeLote, idDaUrl, parseDetalhe, montarRow, checarQualidade, totalDoCatalogo, editalDoFragmento, aplicarEdital, leilaoSemEdital, retirarEdital } from '../../d1lance-parse.mjs';

export const TENANTS_POR_CHAVE = TENANTS;

// 23/12: 1 fragmento por lote pronto, com pausa. Falha não derruba a coleta: o lote segue com o link da página do edital.
async function enriquecer(rows) {
  let pdf = 0, html = 0, sem = 0, falhas = 0, motivo = '';
  for (const r of rows) {
    if (!/\/edital_do_leilao\/\d+$/.test(r.link_edital || '')) continue;
    try {
      const resp = await fetch(r.link_edital, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36' }, signal: AbortSignal.timeout(20000) });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const frag = await resp.text();
      if (aplicarEdital(r, editalDoFragmento(frag))) pdf++;
      else if (leilaoSemEdital(frag)) { retirarEdital(r); sem++; } else html++;
    } catch (e) { falhas++; motivo = String(e?.message || e).slice(0, 80); }
    await new Promise((ok) => setTimeout(ok, 300));
  }
  return `edital: ${pdf} em PDF · ${html} só na página do site · ${sem} sem edital no site · ${falhas} não lido(s)${motivo ? ` (${motivo})` : ''}`;
}

export default {
  chave: 'd1lance',
  fetch: 'fetch',
  catalogo: CATALOGO,
  paginaParam: 'page',
  maxPages: 1,    // catálogo inteiro numa página (Livewire `lastPage: 1`); o totalDoCatalogo acusa se isso mudar
  maxRefresh: 40,
  tenants: Object.values(TENANTS),
  // VEÍCULOS (23/12). `complemento` vazio: tudo já vem do JSON do lote.
  veiculos: { catalogo: CATALOGO_VEICULOS, maxPages: 1, listaCompleta: true, parseDetalhe: parseDetalheVeiculo, complemento: () => ({}) },
  // Sem `extrairUrlsDeEvento`: com ele o motor não confere o `totalDoCatalogo` (nível de evento não existe aqui).
  parse: { extrairUrlsDeLote, idDaUrl, parseDetalhe, montarRow, checarQualidade, totalDoCatalogo },
  enriquecerProntos: enriquecer,
  conhecimento: {
    plataforma: 'Própria (Laravel + Livewire), server-rendered', acesso: 'fetch-direto', custo: 'gratis', anti_bot: 'nenhum',
    enumeracao: '/navegar-pelo-mapa?tipo_filtro=imoveis (página única) → /lote/<bairro-cidadeuf>/<id>; detalhe no componente Livewire `sidebar`',
    url_lote: '/lote/<slug>/<id>', scraper: 'scraper-d1lance.mjs',
  },
};
