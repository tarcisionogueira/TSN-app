/**
 * Parser puro — front Next.js "/lotes" da Suporte Leilões com a lista no payload RSC (14/12, Golden Lance).
 *
 * A Golden Lance migrou do template antigo (`/buscador?categoria=1`, que agora redireciona para `/lotes`) para este
 * front. Os cards e a página do lote são montados no navegador (`lei-skel`), mas o SERVIDOR já manda a página inteira
 * de lotes no payload `self.__next_f.push([1,"…"])`: `{"lots":[{id, slug, title, category, imageUrl, gallery,
 * initialBid, currentBid, appraisalValue, statusLabel, deadlineAt, city, state, auctionTitle, judicial, directSale,
 * consignorLabel…}], …, "total":111, "page":1, "pages":10}`. Fetch simples, sem Puppeteer. Os `id` são os MESMOS do
 * template antigo (35591, 35730…), então o `fonte_id` dos veículos já gravados (`slv_goldenlance_<id>`) continua.
 */

// Junta os pedaços de string do RSC (cada `push([1,"…"])` é um literal JSON escapado) num texto só.
export function textoRsc(html) {
  let out = '';
  for (const m of String(html || '').matchAll(/self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g)) {
    try { out += JSON.parse(m[1]); } catch { /* pedaço malformado: os outros seguem; quem chama confere `lots` */ }
  }
  return out;
}

// Recorta o valor JSON que começa em `ini` (array ou objeto), respeitando strings.
function recortarJson(txt, ini) {
  const abre = txt[ini], fecha = abre === '[' ? ']' : '}';
  let prof = 0, emStr = false, esc = false;
  for (let i = ini; i < txt.length; i++) {
    const c = txt[i];
    if (emStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') emStr = false; continue; }
    if (c === '"') emStr = true;
    else if (c === abre) prof++;
    else if (c === fecha && --prof === 0) return txt.slice(ini, i + 1);
  }
  return null;
}

/** → { lots: [...], total, page, pages } ou null quando a página não traz a lista (layout mudou / não é este front). */
export function lotesDaPagina(html) {
  const txt = textoRsc(html);
  const i = txt.indexOf('"lots":[');
  if (i < 0) return null;
  const arr = recortarJson(txt, i + '"lots":'.length);
  if (!arr) return null;
  let lots; try { lots = JSON.parse(arr); } catch { return null; }
  if (!Array.isArray(lots)) return null;
  // O trio da paginação vem junto no fim ("total":111,"page":1,"pages":10); `total` solto casaria antes com o
  // contador de uma CATEGORIA ({"id":"Veículos","total":104}).
  const pg = txt.slice(i + 8 + arr.length).match(/"total":(\d+),"page":(\d+),"pages":(\d+)/);
  return { lots, total: pg ? Number(pg[1]) : null, page: pg ? Number(pg[2]) : null, pages: pg ? Number(pg[3]) : null };
}

const ENCERRADO = /vendid|arrematad|encerrad|cancelad|retirad|suspens|sem licitante|condicional/i;
export const loteAberto = (l) => !!l && !ENCERRADO.test(String(l.statusLabel || ''));

const brl = (v) => `R$ ${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Lote do RSC → o mesmo objeto de card que `suporteParsePagina` devolve no template antigo ({ id, href, tipo,
 * descricao, local, valor, foto }), para cair no `mapLoteSuporteVeiculo` sem mudar o resto do coletor.
 * Valor: o lance corrente quando já há lance acima do inicial; senão o inicial.
 */
export function cardDoLote(l) {
  if (!l || l.id == null || !l.slug) return null;
  const ini = Number(l.initialBid) || 0, cor = Number(l.currentBid) || 0;
  const valor = Math.max(ini, cor);
  const local = l.city && l.state ? `${l.city} - ${l.state}` : '';
  return {
    id: String(l.id),
    href: `/lote/${l.slug}`,
    tipo: String(l.category || ''),
    descricao: String(l.title || '').replace(/\s+/g, ' ').trim(),
    local,
    valor: valor > 0 ? brl(valor) : '',
    foto: l.imageUrl || (Array.isArray(l.gallery) ? l.gallery[0] : null) || null,
    avaliacao: Number(l.appraisalValue) || null,
    prazo: Number(l.deadlineAt) > 0 ? new Date(Number(l.deadlineAt)).toISOString() : null,
  };
}
