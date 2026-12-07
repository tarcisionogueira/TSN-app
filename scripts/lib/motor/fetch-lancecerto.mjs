/**
 * TRANSPORTE do LANCE CERTO (07/12). Tudo passa pelo transporte padrão (fetch direto → banco; custo zero), com dois
 * desvios que existem porque a plataforma (VIP legada, ASP.NET) pagina por __doPostBack, sem link:
 *   1. CATÁLOGO: /ajaxhomeLanceCerto/1/… devolve JSON com `Home.LeilaoPaginas`. As páginas seguintes são lidas aqui e
 *      os `Leilao[]` juntados num JSON só — página que não abre derruba o catálogo inteiro (lista pela metade com cara
 *      de completa seria pior: a varredura de sumidos desligaria os lotes dos leilões não lidos).
 *   2. LEILÃO: /leilao/<edital> mostra ~32 lotes e não tem link para os outros. A página do LOTE traz o <select> com
 *      todos os lotes do leilão; então aqui o leilão é aberto, o 1º lote dele é lido e é ESSA página que volta ao motor.
 *      Leilão sem lote ainda (sendo loteado) volta como está.
 */
import { criarMotorFetch } from './fetch-fonte.mjs';

const RE_CATALOGO = /\/ajaxhomeLanceCerto\/(\d+)\//;
const RE_LEILAO = /\/leilao\/([A-Za-z0-9]+)\/?$/;

export function criarMotorLanceCerto(cfg) {
  const base = criarMotorFetch(cfg.chave);

  async function catalogo(url, opts) {
    const r1 = await base.fetchFonte(url, opts);
    if (!r1.html) return r1;
    let j; try { j = JSON.parse(r1.html); } catch { return { html: null, via: `catálogo não é JSON (${String(r1.html).slice(0, 40)})` }; }
    const paginas = Math.min(Number(j?.Home?.LeilaoPaginas) || 1, 20);
    const leiloes = [...(j.Leilao || [])];
    for (let p = 2; p <= paginas; p++) {
      const rp = await base.fetchFonte(url.replace(RE_CATALOGO, `/ajaxhomeLanceCerto/${p}/`), opts);
      let jp = null; try { jp = rp.html ? JSON.parse(rp.html) : null; } catch { /* trata abaixo */ }
      if (!Array.isArray(jp?.Leilao)) return { html: null, via: `catálogo: página ${p} de ${paginas} não abriu (${rp.via || 'sem JSON'})` };
      leiloes.push(...jp.Leilao);
    }
    return { html: JSON.stringify({ ...j, Leilao: leiloes }), via: r1.via };
  }

  async function leilao(url, opts) {
    const ed = url.match(RE_LEILAO)[1];
    const r = await base.fetchFonte(url, opts);
    if (!r.html) return r;
    const lote = (r.html.match(new RegExp(`/leilao/${ed}/lote/(\\d+)`)) || [])[1];
    if (!lote) return r; // leilão ainda sem lote publicado
    const rl = await base.fetchFonte(new URL(`/leilao/${ed}/lote/${lote}`, url).href, opts);
    // O lote não abriu: fica com os cards do leilão (lista parcial, mas o motor sabe que leu o evento).
    return rl.html && /ContentPlaceHolder1_drpLote/.test(rl.html) ? { html: rl.html, via: rl.via } : r;
  }

  async function fetchFonte(url, opts = {}) {
    const u = String(url);
    if (RE_CATALOGO.test(u)) return catalogo(u, opts);
    if (RE_LEILAO.test(u)) return leilao(u, opts);
    return base.fetchFonte(u, opts);
  }
  return { fetchFonte, estado: base.estado };
}
