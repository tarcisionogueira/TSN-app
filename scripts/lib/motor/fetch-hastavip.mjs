/**
 * TRANSPORTE da rede HASTA VIP (07/12). Catálogo e leilões vêm dos sites dos leiloeiros pelo transporte padrão
 * (fetch direto → banco). A página do LOTE não existe no site: ele responde 302 para o portal
 * (www.leilaovip.com.br/externo/<id>), que redireciona para /canal, grava o cookie `__CBCanal` e volta. Sem guardar o
 * cookie entre os saltos, o fetch entra em laço ("redirect count exceeded" — recon de 07/12). Aqui os saltos são
 * seguidos à mão, com o cookie, só para o portal. Custo zero; sem Bright Data e sem banco (o pg_net não guarda cookie).
 */
import { criarMotorFetch } from './fetch-fonte.mjs';
import { urlPortal, PORTAL } from '../hastavip-parse.mjs';

export function criarMotorHastaVip(cfg) {
  const base = criarMotorFetch(cfg.chave);
  const jar = new Map(); // um "canal" por execução basta: o portal reaproveita o cookie
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const guardar = (r) => {
    for (const c of r.headers.getSetCookie?.() || []) {
      const kv = c.split(';')[0]; const i = kv.indexOf('=');
      if (i > 0) jar.set(kv.slice(0, i).trim(), kv.slice(i + 1));
    }
  };

  async function viaPortal(url) {
    let u = urlPortal(url);
    if (!u) return { html: null, via: 'url de lote sem id' };
    try {
      for (let salto = 0; salto < 8; salto++) {
        const c = new AbortController();
        const t = setTimeout(() => c.abort(), 25000);
        const r = await fetch(u, { signal: c.signal, redirect: 'manual', headers: { 'User-Agent': '', cookie: cookie() } });
        clearTimeout(t);
        guardar(r);
        if (r.status >= 300 && r.status < 400) {
          const dest = new URL(r.headers.get('location') || '/', u);
          // /StatusCode/404 = anúncio que saiu do portal: RESPOSTA do site (como um 404), não falha do caminho.
          if (/\/StatusCode\/404/i.test(dest.pathname)) return { html: null, via: 'inexistente (portal: StatusCode/404)' };
          u = dest.href;
          continue;
        }
        if (r.status === 404 || r.status === 410) return { html: null, via: `inexistente (portal: HTTP ${r.status})` };
        if (!r.ok) return { html: null, via: `portal: HTTP ${r.status}` };
        const html = await r.text();
        return html ? { html, via: 'gratis' } : { html: null, via: 'portal: corpo vazio' };
      }
      return { html: null, via: `portal: redirecionamentos demais (último ${u.replace(PORTAL, '')})` };
    } catch (e) {
      return { html: null, via: `portal: rede ${String(e?.name === 'AbortError' ? 'timeout 25s' : e?.cause?.code || e?.message || e).slice(0, 60)}` };
    }
  }

  async function fetchFonte(url, opts = {}) {
    return /\/lote\/(?:[^/]*?-)?\d+\/?$/.test(String(url)) ? viaPortal(url) : base.fetchFonte(url, opts);
  }
  return { fetchFonte, estado: base.estado };
}
