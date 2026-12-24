/**
 * LOTES SEM CATEGORIA — LeilãoPro (24/12, pedido do dono: "imóveis e veículos de todos os leiloeiros").
 *
 * O coletor lê `/leilao/lotes/imoveis` e `/leilao/lotes/veiculos`. O leiloeiro que publica o lote SEM categoria não aparece
 * em nenhuma das duas: a Lipinski tinha 3 veículos em leilão e saía "site sem veículo em aberto (catálogo lido inteiro)".
 * Medido em 24/12 nos 94 sites que abriram: 135 lotes à venda, em 28 sites, fora do acervo (Agili 22, Zaccarias 21, Bianchi 9…).
 *
 * `/leilao/proximos` lista TODOS os leilões com o número de lotes de cada um. Só o leilão cujo número não fecha com o que as
 * categorias mostraram é aberto (`/leilao/<slug>/lotes/lista`). Lote em categoria ERRADA (633 no mesmo dia: os carros do
 * leilão da Senad na Zaccarias em "diversos"; terrenos em "terreno", "casa-na-praia") entra quando o TÍTULO diz que é do tipo
 * procurado. A decisão final (imóvel/veículo, encerrado, regra do acervo) continua do coletor, pela página do lote.
 *
 * Fora: leilão de teste da plataforma e leilão da PGFN (os lances são no Comprei, que já coletamos: duplicaria — 35 lotes do
 * Luis Leiloeiro). Sempre pela via grátis.
 */
import { extrairUrlsDeLote } from './leilaopro-parse.mjs';

const RE_TESTE = /(?:^|-)(?:simulacao|simulado|teste|treinamento)(?:-|$)/i;
const RE_COMPREI = /comprei\.pgfn/i;
const slugDe = (u) => (String(u).match(/\/leilao\/([^/?#]+)\/lote_id\//) || [])[1] || null;

const RE_IMOVEL = /\b(?:im[óo]ve(?:l|is)|terrenos?|casas?|sobrados?|apartamentos?|apto|salas?|pr[ée]dios?|galp(?:[ãa]o|[õo]es)|pavilh(?:[ãa]o|[õo]es)|fazendas?|s[íi]tios?|ch[áa]caras?|glebas?|lojas?|[áa]rea (?:rural|urbana|de terras?|industrial)|fra[çc][ãa]o de (?:terreno|campo|terras?)|hectares?|matr[íi]cula)(?![A-Za-zÀ-ÿ])/i;
const RE_VEICULO = /\b(?:ve[íi]culos?|autom[óo]ve(?:l|is)|carros?|motos?|motocicletas?|motonetas?|caminh(?:[ãa]o|[õo]es)|caminhonetes?|camionetas?|camionetes?|[ôo]nibus|micro-?[ôo]nibus|reboques?|semi-?reboques?|carretas?|fiat|vw|volkswagen|gm|chevrolet|ford|honda|yamaha|suzuki|renault|toyota|hyundai|citro[eë]n|peugeot|nissan|mitsubishi|mmc|jeep|bmw|audi|kia|scania|volvo|iveco|m\.? ?benz|mercedes(?:-benz)?|placas?)(?![A-Za-zÀ-ÿ])/i;
/** O que o título do cartão diz: 'imovel', 'veiculo' ou null (não diz). */
export const tipoPeloTitulo = (t) => (RE_VEICULO.test(t || '') ? 'veiculo' : RE_IMOVEL.test(t || '') ? 'imovel' : null);

/** Título de cada lote de uma listagem, do texto da foto (`alt="LOTE 001 - HONDA/CG 125"`) → Map id → título. */
export function titulosDosLotes(html) {
  const h = String(html || ''), out = new Map();
  const ids = [...h.matchAll(/\/lote_id\/(\d+)/g)]; let i = -1;
  for (const m of h.matchAll(/alt=["']LOTE\s+\S+\s+-\s+([^"'<>]{3,300})/gi)) {
    while (i + 1 < ids.length && ids[i + 1].index < m.index) i++;
    if (i >= 0 && !out.has(ids[i][1])) out.set(ids[i][1], m[1].trim());
  }
  return out;
}

/** Leilões da página `/leilao/proximos` → Map slug → nº de lotes do cartão (null = não deu para ler). */
export function leiloesProximos(html) {
  const out = new Map();
  const h = String(html || '');
  const pos = [...h.matchAll(/\/leilao\/([^"'/?#\s]+)\/lotes\/lista/g)].filter((m, i, a) => a.findIndex((x) => x[1] === m[1]) === i);
  pos.forEach((m, i) => {
    const trecho = h.slice(m.index, pos[i + 1]?.index ?? h.length).replace(/<[^>]+>/g, ' ');
    const n = trecho.match(/(\d+)\s+LOTES?\b/i);
    if (!RE_TESTE.test(m[1])) out.set(m[1], n ? Number(n[1]) : null);
  });
  return out;
}

/** Categorias do menu do próprio site (`/leilao/lotes/<categoria>`). */
export const categoriasDoMenu = (html) => [...new Set([...String(html || '').matchAll(/href=["'](\/leilao\/lotes\/[a-z0-9-]+)["']/gi)].map((m) => m[1]))];

/**
 * @param urls Map id → url do que a categoria do coletor já trouxe
 * @returns { extras: Map id → url, falha: string|null } — com `falha`, a lista não prova que um lote saiu do site
 */
export async function lotesSemCategoria(fetchFonte, tenant, urls, { lidas = [], maxPaginas = 5 } = {}) {
  const extras = new Map();
  const tipo = lidas.some((c) => /veiculo/.test(c)) ? 'veiculo' : 'imovel';
  const abrir = async (caminho) => (await fetchFonte(`${tenant.base}${caminho}`, { semBD: true }))?.html || null;
  const listaDoLeilao = new Map();
  const abrirLeilao = async (slug) => { if (!listaDoLeilao.has(slug)) listaDoLeilao.set(slug, await abrir(`/leilao/${slug}/lotes/lista`)); return listaDoLeilao.get(slug); };
  // Site que republica o Comprei (Luis Leiloeiro, 24/12: 194 de 200 imóveis): tira esses leilões do que a categoria trouxe.
  if (tenant.espelhaComprei) {
    for (const slug of new Set([...urls.values()].map(slugDe).filter(Boolean))) {
      const h = await abrirLeilao(slug);
      // Sem abrir não dá para saber de quem é o lote: não entra (o próximo dia lê de novo).
      if (!h || RE_COMPREI.test(h)) for (const [id, u] of [...urls]) if (slugDe(u) === slug) urls.delete(id);
    }
  }
  const inicio = await abrir('/leilao/proximos');
  if (!inicio) return { extras, falha: 'página de próximos leilões não abriu' };
  const leiloes = leiloesProximos(inicio);
  const vistos = new Map(urls);
  const incompletos = () => {
    const n = new Map();
    for (const u of vistos.values()) { const s = slugDe(u); if (s) n.set(s, (n.get(s) || 0) + 1); }
    return [...leiloes].filter(([s, total]) => total == null || (n.get(s) || 0) < total).map(([s]) => s);
  };
  if (!incompletos().length) return { extras, falha: null };

  const deOutra = new Map(); // id → url, em categoria errada e do tipo procurado pelo título
  for (const cat of categoriasDoMenu(inicio)) {
    if (lidas.includes(cat)) continue;
    const principal = /\/(?:imoveis|veiculos)$/.test(cat);
    for (let p = 1; p <= maxPaginas; p++) {
      const h = await abrir(p > 1 ? `${cat}?page_a=${p}` : cat);
      // Categoria que não abriu: o lote dela pareceria "sem categoria". Não acrescenta nada nesta rodada.
      if (!h) return { extras, falha: `categoria ${cat} não abriu` };
      const titulos = principal ? null : titulosDosLotes(h);
      for (const [id, u] of extrairUrlsDeLote(h, tenant.base)) {
        if (!principal && !urls.has(id) && slugDe(u) && tipoPeloTitulo(titulos.get(id)) === tipo) deOutra.set(id, u);
        vistos.set(id, u);
      }
      if (!new RegExp(`[?&]page_a=${p + 1}(?!\\d)`).test(h.replace(/&amp;/g, '&'))) break;
    }
  }
  let falha = null;
  for (const slug of incompletos()) {
    const h = await abrirLeilao(slug);
    if (!h) { falha = `leilão ${slug.slice(0, 60)} não abriu`; continue; }
    if (RE_COMPREI.test(h)) continue;
    const titulos = titulosDosLotes(h);
    for (const [id, u] of extrairUrlsDeLote(h, tenant.base)) {
      const t = tipoPeloTitulo(titulos.get(id));
      if (!vistos.has(id) && slugDe(u) === slug && (!t || t === tipo)) extras.set(id, u);
    }
  }
  for (const [id, u] of deOutra) {
    if (tenant.espelhaComprei) { const h = await abrirLeilao(slugDe(u)); if (!h || RE_COMPREI.test(h)) continue; }
    extras.set(id, u);
  }
  return { extras, falha };
}
