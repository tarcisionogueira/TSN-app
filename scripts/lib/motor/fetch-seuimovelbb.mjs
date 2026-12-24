/**
 * TRANSPORTE do SEU IMÓVEL BB (24/12). O catálogo é um POST de formulário que exige a sessão aberta pelo GET da própria
 * página (cookie PHPSESSID + o código de sessão que a página entrega em `#_cppnp`), então não passa pelo fetch padrão.
 * Devolve UM JSON { total, cards } com todas as páginas; página que não abre derruba o catálogo inteiro (lista pela
 * metade com cara de completa faria a varredura de sumidos desligar imóvel que está no site). As páginas de imóvel e da
 * operadora seguem no transporte padrão.
 */
import { criarMotorFetch } from './fetch-fonte.mjs';
import { definirAtivosGestao } from '../seuimovelbb-parse.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const MAX_PAGINAS = 40;
const pausa = (ms) => new Promise((r) => setTimeout(r, ms));

export async function carregarAtivosGestao() {
  const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL, KEY = process.env.SUPABASE_SERVICE_KEY;
  const ids = [];
  try {
    for (let de = 0; ; de += 1000) {
      const r = await fetch(`${SB}/rest/v1/imoveis_leilao?select=fonte_id&fonte=eq.GESTAOLEILOES&ativo=eq.true&order=fonte_id&limit=1000&offset=${de}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}` }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const linhas = await r.json();
      ids.push(...linhas.map((l) => l.fonte_id));
      if (linhas.length < 1000) break;
    }
    definirAtivosGestao(ids);
    console.log(`   [SEUIMOVELBB] ${ids.length} lotes ativos da GESTAOLEILOES para conferir repetidos`);
  } catch (e) {
    definirAtivosGestao(null);
    console.log(`⚠️ [SEUIMOVELBB] não li os ativos da GESTAOLEILOES (${String(e?.message || e).slice(0, 80)}) — todo lote do Lance no Leilão fica de fora nesta rodada`);
  }
}

export function criarMotorSeuImovelBB(cfg) {
  const base = criarMotorFetch(cfg.chave);

  async function catalogo(url) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' }, signal: AbortSignal.timeout(25000) });
      if (!r.ok) return { html: null, via: `catálogo: HTTP ${r.status}` };
      const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
      const sessao = ((await r.text()).match(/id="_cppnp"[^>]*>([^<]*)</) || [])[1];
      if (!cookie || !sessao) return { html: null, via: 'catálogo: a página não abriu a sessão' };
      const cards = [];
      let total = null;
      for (let p = 1; p <= MAX_PAGINAS; p++) {
        const x = await fetch(url, {
          method: 'POST', signal: AbortSignal.timeout(30000),
          headers: { 'User-Agent': UA, Cookie: cookie, Referer: url, 'X-Requested-With': 'XMLHttpRequest' },
          body: new URLSearchParams({ pagina: p, categorias: '', tipoVenda: '', tipoPagamento: '', evolua: '', localidade: '||', minimo: '', maximo: '', texto: '', ordem: 0, contento: 0, cppnp: sessao }),
        });
        if (!x.ok) return { html: null, via: `catálogo: página ${p} HTTP ${x.status}` };
        const j = JSON.parse(await x.text());
        if (!j.sucesso) return { html: null, via: `catálogo: página ${p} recusada (${String(j.erro || 'sem motivo').slice(0, 60)})` };
        total = Number(j.imoveis);
        const novos = String(j.lista || '').split(/(?=<div class="col-lg-3 col-md-6 col-sm-12 py-2">)/).filter((c) => /\/imovel\/id\/\d+/.test(c));
        cards.push(...novos);
        if (!novos.length || cards.length >= total) break;
        await pausa(500);
      }
      return { html: JSON.stringify({ total, cards }), via: 'gratis' };
    } catch (e) { return { html: null, via: `catálogo: ${String(e?.cause?.code || e?.message || e).slice(0, 80)}` }; }
  }

  async function fetchFonte(url, opts = {}) {
    if (/seuimovelbb\.com\.br\/catalogo$/.test(String(url))) { await carregarAtivosGestao(); return catalogo(String(url)); }
    return base.fetchFonte(url, opts);
  }
  return { fetchFonte, estado: base.estado };
}
