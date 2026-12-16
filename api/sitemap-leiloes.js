/**
 * /sitemap-leiloes.xml — o mapa que o Google usa para achar as 33 mil páginas novas.
 *
 * POR QUE ELE PRECISA EXISTIR: sem sitemap, o robô só encontra o que está linkado, e um
 * acervo desse tamanho levaria meses para ser descoberto (ou nunca seria, nas cidades
 * pequenas). Com sitemap, o Google recebe a lista pronta.
 *
 * FORMATO: índice + partes. O protocolo limita 50 mil URLs (e 50 MB) por arquivo; usamos
 * partes de 5 mil para cada requisição ser rápida e barata — e para uma parte que falhe não
 * levar o mapa inteiro junto.
 *   /sitemap-leiloes.xml         → índice: aponta para as partes
 *   /sitemap-leiloes.xml?p=1..N  → cada parte com até 5 mil imóveis
 *   parte 0                      → as páginas de estado e de cidade (o esqueleto do site)
 *   /sitemap-hubs.xml            → SÓ o esqueleto, num arquivo próprio (ver abaixo)
 *
 * ─── OS HUBS SAÍRAM DE DENTRO DA PILHA (30/08) ────────────────────────────────────────────
 * Medido no Search Console, recém-conectado: **27 impressões e 3 cliques em 12 meses**, todas
 * na home. Nenhuma página de `/leilao/` apareceu uma vez sequer. E não é defeito nosso — cinco
 * causas foram testadas e descartadas: robots libera, a página é renderizada NO SERVIDOR,
 * responde `index, follow`, o canonical usa o mesmo host do sitemap, e não há lote vencido no
 * mapa (a limpeza horária funciona). O sitemap foi baixado pelo Google em 30/08 às 04:02, com
 * 32.893 URLs submetidas, zero erro — e zero indexada.
 *
 * O que sobra é o desfecho padrão de domínio NOVO com 30 mil páginas de molde: o Google
 * descobre e escolhe não indexar. Mas há uma parte que É nossa, e é esta:
 *
 *   30.544 páginas de LOTE ....... ninguém busca "apartamento no condomínio edifício X"
 *    2.604 páginas de CIDADE ..... "leilão de imóveis em Guarulhos" é busca real
 *       28 páginas de ESTADO ..... idem
 *
 * São ~12 lotes por cidade. As 2.632 URLs com demanda de busca estavam afogadas entre 30.544
 * sem demanda, todas no mesmo índice — e em domínio novo o orçamento de rastreamento é
 * minúsculo. `/sitemap-hubs.xml` separa a lista curta que interessa; `SITEMAP_LOTES=1`
 * devolve os lotes ao índice quando houver autoridade para sustentá-los.
 *
 * ⚠️ SEGURAR NO SITEMAP NÃO É DESINDEXAR. As páginas de lote seguem `index, follow` e
 * linkadas a partir dos hubs — o Google continua livre para rastreá-las. A diferença é parar
 * de EMPURRAR 30 mil URLs de uma vez. Pôr `noindex` nelas seria outra coisa, destrutiva e
 * lenta de reverter, e não é o que este ajuste faz.
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;
const SITE = 'https://www.bidprobrasil.com.br';
const POR_PARTE = 5000;
// Lotes no índice: desligado enquanto o domínio não tem autoridade (ver cabeçalho).
// `SITEMAP_LOTES=1` na Vercel religa sem tocar no código.
const LOTES_NO_INDICE = process.env.SITEMAP_LOTES === '1';
const UFS = ['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const slug = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 70);

/**
 * TUDO AQUI PASSA POR RPC, de propósito. Um `select=...&limit=5000` no PostgREST volta com
 * 1.000 linhas e status 200 — o mapa perderia 4 de cada 5 páginas em silêncio, e ninguém
 * descobriria (um sitemap incompleto não dá erro, só entrega menos). As funções devolvem UM
 * valor jsonb, que não tem teto de linhas.
 */
// E-books e cursos ATIVOS para o sitemap. Falha de leitura vira lista vazia com log: o mapa dos leilões não pode
// cair por causa da loja (a vitrine /educacao entra de qualquer forma e linka os produtos).
async function lojaEducacional() {
  const ler = async (tabela, tipo) => {
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/${tabela}?ativo=eq.true&select=id,titulo`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) { console.error('[sitemap] loja', tabela, r.status); return []; }
      return (await r.json()).map((p) => ({ ...p, tipo }));
    } catch (e) { console.error('[sitemap] loja', tabela, e?.message); return []; }
  };
  const [e, c] = await Promise.all([ler('ebooks_admin', 'ebook'), ler('cursos_admin', 'curso')]);
  return [...e, ...c];
}

async function rpc(nome, corpo = {}) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${nome}`, {
    method: 'POST',
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(corpo), signal: AbortSignal.timeout(20000),
  });
  // 21/10: nome da RPC + começo do corpo no erro — só o status no log da Vercel não dizia
  // qual consulta quebrou nem por quê (timeout, função inexistente, permissão).
  if (!r.ok) throw new Error(`supabase ${r.status} rpc/${nome}: ${(await r.text().catch(() => '')).slice(0, 160)}`);
  return r.json();
}

export default async function handler(req, res) {
  if (!SUPABASE_URL || !SERVICE_KEY) return res.status(500).send('indisponível');
  const u = new URL(req.url, 'http://x');
  const p = u.searchParams.get('p');
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=21600, stale-while-revalidate=86400');

  try {
    // ── Índice ──
    if (p === null) {
      const hoje = new Date().toISOString().slice(0, 10);
      // A parte 0 (hubs) entra SEMPRE. As partes de lote só com SITEMAP_LOTES=1 — e aí a
      // contagem de partes é feita, senão nem se gasta a chamada.
      let numeros = ['0'];
      if (LOTES_NO_INDICE) {
        const total = Number(await rpc('acervo_total_ativos')) || 0;
        const partes = Math.max(1, Math.ceil(total / POR_PARTE));
        numeros = numeros.concat(Array.from({ length: partes }, (_, i) => String(i + 1)));
      }
      const itens = numeros
        .map((n) => `<sitemap><loc>${SITE}/sitemap-leiloes.xml?p=${n}</loc><lastmod>${hoje}</lastmod></sitemap>`).join('');
      return res.status(200).send(`<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${itens}</sitemapindex>`);
    }

    // ── Parte 0: esqueleto (estados + cidades) ──
    if (p === '0') {
      const linhas = await rpc('acervo_cidades_todas');
      const cidades = new Set(); const ufs = new Set();
      (Array.isArray(linhas) ? linhas : []).forEach((r) => {
        const uf = String(r.uf || '').toUpperCase();
        if (!UFS.includes(uf)) return;
        ufs.add(uf);
        if (r.cidade_norm) cidades.add(`${uf}/${r.cidade_norm}`);
      });
      // Loja educacional (09/11): vitrine + cada e-book/curso ativo, nas páginas montadas no servidor (api/publico).
      const produtos = await lojaEducacional();
      const urls = [
        `<url><loc>${SITE}/leiloes</loc><changefreq>daily</changefreq><priority>0.9</priority></url>`,
        `<url><loc>${SITE}/sobre</loc><changefreq>monthly</changefreq><priority>0.8</priority></url>`,
        `<url><loc>${SITE}/educacao</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>`,
        `<url><loc>${SITE}/politica-de-reembolso</loc><changefreq>yearly</changefreq><priority>0.3</priority></url>`,
        ...produtos.map((p) => `<url><loc>${SITE}/${p.tipo}/${p.id}/${slug(p.titulo || p.tipo)}</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>`),
        ...[...ufs].map((uf) => `<url><loc>${SITE}/leiloes/${uf.toLowerCase()}</loc><changefreq>daily</changefreq><priority>0.8</priority></url>`),
        ...[...cidades].map((k) => { const [uf, c] = k.split('/'); return `<url><loc>${SITE}/leiloes/${uf.toLowerCase()}/${esc(c)}</loc><changefreq>daily</changefreq><priority>0.7</priority></url>`; }),
      ].join('');
      return res.status(200).send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
    }

    // ── Partes 1..N: imóveis ──
    // 05/12: com os lotes FORA do índice, nenhuma parte 1..N é anunciada — mas robôs seguiam pedindo as URLs antigas,
    // e cada pedido custava ~18 s de banco (média de 375 chamadas; máx. 44 s), competindo com o app e estourando o
    // AbortSignal (122 timeouts em 7 dias). Sem o flag, a parte não existe: 404 sem tocar no banco, cacheado na CDN.
    if (!LOTES_NO_INDICE) {
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=86400');
      return res.status(404).send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>');
    }
    const n = Math.max(1, Math.min(200, Number(p) || 1));
    const linhas = await rpc('acervo_sitemap_parte', { p_offset: (n - 1) * POR_PARTE, p_limite: POR_PARTE });
    const urls = (Array.isArray(linhas) ? linhas : []).map((im) => {
      const lastmod = im.em ? String(im.em).slice(0, 10) : null;
      return `<url><loc>${SITE}/leilao/${im.id}/${slug(im.titulo || 'imovel')}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>weekly</changefreq><priority>0.6</priority></url>`;
    }).join('');
    return res.status(200).send(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`);
  } catch (e) {
    console.error('[sitemap-leiloes]', e?.message || e);
    return res.status(500).send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>');
  }
}
