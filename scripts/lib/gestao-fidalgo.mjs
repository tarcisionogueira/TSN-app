/**
 * FIDALGO — a lista de lotes saiu do HTML (24/12). Até 23/12 `leilao.php?idLeilao=N` trazia os cards prontos; em 24/12 a
 * página vem com "Nenhum bem listado" e o navegador pede a lista depois, por POST em `leilao.php` (action 0 = categorias,
 * action 1 = cards), com a sessão aberta pelo GET (cookie + campo oculto `search`). Sem isto a coleta caiu de 813 para 447
 * lotes de um dia para o outro com status "ok". Mesmo desenho de sessão do Seu Imóvel BB.
 *
 * Pedimos a lista POR CATEGORIA: é o site quem diz se o lote é imóvel ou veículo (o card novo traz só "TD" ou "Imóvel
 * 800m²"). O texto completo está na página do lote, em `.lote-detalhe-descricao`.
 */
import { decodificarEntidades } from '../../api/_texto-imovel.js';

const BASE = 'https://www.fidalgoleiloes.com.br/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const MAX_PAGINAS = 40;
const texto = (h) => decodificarEntidades(String(h || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const num = (s) => parseFloat(String(s || '').replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.')) || 0;

export const listaPorPost = (dominio, html) => /fidalgoleiloes/.test(dominio) && /Nenhum bem listado/i.test(html) && /carregarFiltro/.test(html);
export const FECHADO = /encerrad|arrematad|vendid|cancelad|suspens|retirad|sustad/i;

export function classeDaCategoria(nome) {
  const n = String(nome || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (/veiculo|motocic|caminh|automove/i.test(n)) return 'veiculo';
  if (/imove|terreno|gleba|galp|apartament|casas?\b|rura(?:l|is)|predio|comerciais/i.test(n)) return 'imovel';
  return null;
}

/** HTML de uma página da lista → cards [{ idLote, texto, local, valor, status, proposta, html }]. Três desenhos convivem. */
export function cardsDaLista(conteudo) {
  const h = String(conteudo || '');
  const partes = h.split(/(?=<div class="col-md-6 col-lg-4 mb-4">|<div class="mb-4 back-11 lotePadrao\b)/).filter((p) => /idLote=\d+|fotos\/\d+_/.test(p));
  return partes.map((p) => {
    const idLote = (p.match(/idLote=(\d+)/) || p.match(/fotos\/(\d+)_/) || [])[1];
    const t = texto(p);
    const m = t.match(/(Lance inicial|Proposta m[íi]nima)\s*:?\s*R\$\s*([\d.]+,\d{2})/i);
    const local = texto((p.match(/<b>Local(?: do bem)?:\s*<\/b>([\s\S]*?)<\/div>/i) || [])[1]) || null;
    const carta = (p.match(/<b>Local:[\s\S]*?<\/div>\s*<div[^>]*>([\s\S]*?)<\/div>/i) || [])[1];
    const padrao = (p.match(/<b>Processo:[\s\S]*?<\/div>\s*<div>([\s\S]*?)<\/div>/i) || [])[1];
    return { idLote, texto: texto(carta ?? padrao) || null, local, valor: m ? num(m[2]) : 0, proposta: !!m && /proposta/i.test(m[1]),
      status: texto((p.match(/id="st\d+"[^>]*>([^<]*)/) || [])[1]), foto: (p.match(/sishp\/leilao\/\d+\/fotos\/[^'"]+/) || [])[0] || null, html: p };
  });
}

/** Página do lote → { titulo, descricao, local, valor, avaliacao, fotos }. */
export function fichaDoLote(html) {
  const h = String(html || '');
  const bloco = (h.match(/lote-detalhe-descricao[^>]*>([\s\S]*?)<\/article>/i) || [])[1];
  if (!bloco) return null;
  const t = texto(bloco.replace(/<br\s*\/?>/gi, ' '));
  const local = (t.match(/Local do\(s\) bem\(?n?s?\)?:\s*(.+?)(?=\s+(?:Lance inicial|DESCRI[ÇC][ÃA]O|Visita[çc][ãa]o)|$)/i) || [])[1]?.trim() || null;
  const descricao = (t.match(/DESCRI[ÇC][ÃA]O D[OE]S? BE(?:M|NS):\s*([\s\S]+)/i)?.[1] || t).replace(/\s*Lance inicial:\s*R\$[\s\S]*$/i, (x) => x.replace(/^\s*Lance inicial:\s*R\$\s*[\d.,]+/i, '')).trim().slice(0, 8000);
  return { titulo: texto((h.match(/<h2 class="h5[^>]*>([^<]*)/i) || [])[1]) || null, descricao: descricao || null, local,
    valor: num((t.match(/(?:Lance inicial|Proposta m[íi]nima):\s*R\$\s*([\d.]+,\d{2})/i) || [])[1]),
    avaliacao: num((t.match(/(?:VALOR (?:DE|DA) AVALIA[ÇC][ÃA]O|AVALIA[ÇC][ÃA]O(?: TOTAL)?)\s*:?\s*R\$\s*([\d.]+,\d{2})/i) || [])[1]),
    fotos: [...new Set([...h.matchAll(/<img src="(sishp\/leilao\/\d+\/fotos\/[^"]+)"/g)].map((m) => BASE + m[1]))].slice(0, 12) };
}

/** Card novo → o HTML que `parseCardPadrao` já entende (categoria, local, lance e situação nos lugares de sempre). */
export function comoCardPadrao(card, ficha) {
  const esc = (s) => String(s || '').replace(/</g, '&lt;');
  const desc = ficha?.descricao || card.texto || '';
  return { idLote: card.idLote, vendaDireta: card.proposta,
    html: `<div class="col-12 lotePadraoBens"><div>IMÓVEL: ${esc(desc)}</div></div><p>Local do bem: ${esc(card.local || ficha?.local)}</p><p>Lances 0</p>`
      + `<div class="lotePadraoStatus text-center">${esc(card.status)}</div><p>Lance inicial R$ ${(card.valor || ficha?.valor || 0).toFixed(2).replace('.', ',')}</p>${card.foto ? `<img src="${card.foto}">` : ''}` };
}

/** Baixa a lista inteira do leilão, por categoria. Página que não abre = erro (nunca lista pela metade como completa). */
export async function carregarLista(idLeilao, { fetchImpl = fetch, pausaMs = 250 } = {}) {
  const url = `${BASE}leilao.php?idLeilao=${idLeilao}`;
  const r = await fetchImpl(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`leilão ${idLeilao}: HTTP ${r.status}`);
  const cookie = (r.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
  const search = ((await r.text()).match(/<input type="hidden" name="search" value="([^"]*)"/) || [])[1];
  if (!cookie || !search) throw new Error(`leilão ${idLeilao}: a página não abriu a sessão`);
  const post = async (campos) => {
    const x = await fetchImpl(`${BASE}leilao.php`, { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { 'User-Agent': UA, Cookie: cookie, Referer: url, 'X-Requested-With': 'XMLHttpRequest' },
      body: new URLSearchParams({ ...campos, leilao: idLeilao, search }) });
    if (!x.ok) throw new Error(`leilão ${idLeilao}: lista HTTP ${x.status}`);
    const t = await x.text();
    try { return JSON.parse(t); } catch { throw new Error(`leilão ${idLeilao}: a lista não veio em JSON (${t.slice(0, 40).replace(/\s+/g, ' ')})`); }
  };
  const categorias = (await post({ action: 0 })).categoria || [];
  const cards = []; let declarados = 0;
  for (const c of categorias) {
    const classe = classeDaCategoria(c.nome), total = Number(c.total) || 0;
    if (!classe || !total) continue;
    declarados += total;
    let lidos = 0;
    for (let p = 1; p <= MAX_PAGINAS && lidos < total; p++) {
      const j = await post({ action: 1, pagina: p, 'categoria[]': c.id, inicial: 0, final: 0, ordem: 0, lista: 0 });
      const novos = cardsDaLista(j.sucesso?.conteudo).filter((n) => !cards.some((x) => x.idLote === n.idLote));
      if (!novos.length) break;
      lidos += novos.length;
      cards.push(...novos.map((n) => ({ ...n, classe, categoria: c.nome })));
      await new Promise((ok) => setTimeout(ok, pausaMs));
    }
  }
  return { cards, declarados, categorias };
}
