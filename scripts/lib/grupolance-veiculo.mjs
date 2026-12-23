/**
 * Parser puro — VEÍCULOS DO GRUPO LANCE (23/12). Os imóveis vêm pelo scraper-puppeteer; veículo não vinha. HTML do
 * servidor, sem desafio. `/veiculos?pagina=N` (o parâmetro é `pagina`; `page` é ignorado): 52 lotes em 2 páginas.
 *   • card: link /<uf>/<cidade>/veiculos/<tipo>/<slug>-<id>, preço, modalidade, "Cidade, UF" e as praças com início, fim e
 *     valor. A página do lote só mostra a contagem regressiva, então a data vem DAQUI (guardada por id);
 *   • lote: descrição, avaliação, fotos em tamanho cheio e os PDFs (Grupo_Lance_edital_<id>.pdf).
 */
import { montarRowDom, num } from './dom-parse-util.mjs';
import { checarQualidade } from './leilaopro-parse.mjs';
import { decodificarEntidades } from '../../api/_texto-imovel.js';
import { limparNome } from './veiculos-menores.mjs';

const BASE = 'https://www.grupolance.com.br';
export const TENANTS = { grupolance: { fonte: 'GRUPOLANCE', leiloeiro: 'Grupo Lance', base: BASE } };
export const CATALOGO = '/veiculos';
export const idDaUrl = (url) => (String(url).match(/-(\d+)\/?(?:[?#].*)?$/) || [])[1] || null;

const texto = (h) => decodificarEntidades(String(h || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const iso = (s) => { const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})\D+(\d{2}):(\d{2})/); return m ? `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:00-03:00` : null; };
const cards = new Map(); // id → o que só a lista publica

export function extrairUrlsDeLote(html) {
  const out = new Map();
  for (const bloco of String(html || '').split(/<div class="card-item\b/).slice(1)) {
    const id = (bloco.match(/data-key="(\d+)"/) || [])[1];
    const a = bloco.match(/class="card-title" href="([^"]+)" title="([^"]*)"/);
    if (!id || !a || !/\/veiculos\//.test(a[1])) continue;
    const local = (bloco.match(/class="card-locality"[^>]*title="([^"]+)"/) || [])[1] || '';
    const lm = decodificarEntidades(local).match(/^(.*?),\s*([A-Z]{2})$/);
    const pracas = [...bloco.matchAll(/<ol class="card-instance-date">([\s\S]*?)<\/ol>/g)].map((m) => {
      const li = [...m[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((x) => texto(x[1]));
      return { fim: iso(li[1]), valor: num((li[2] || '').replace(/^R\$\s*/, '')) };
    }).filter((p) => p.fim);
    cards.set(id, {
      titulo: decodificarEntidades(a[2]).trim(), cidade: lm?.[1] || null, estado: lm?.[2] || null, pracas,
      valor: num((bloco.match(/class="card-price">\s*R\$\s*([\d.,]+)/) || [])[1]),
      judicial: /href="\/leiloes\/judiciais"/.test(bloco),
      situacao: texto((bloco.match(/<span class="card-status[^"]*">([\s\S]*?)<\/span>/) || [])[1]),
    });
    out.set(id, new URL(a[1], BASE).href);
  }
  return out;
}

// O tipo sai do título; "VW/16.170" e "M.BENZ/LS 1938" não dizem que são caminhão, a categoria do site diz (menos no Classe
// A, que o site cadastrou errado).
function tituloDoCard(card, url) {
  let t = String(card.titulo).replace(/^REB\s*\//i, 'Reboque ');
  if (card.cidade) t = t.replace(new RegExp(`[,\\s–-]+${card.cidade.replace(/[^\p{L}\p{N} ]/gu, '.')}\\s*[/-]\\s*${card.estado}\\s*$`, 'iu'), '');
  t = limparNome(t).replace(/,\s*(?:prata|pret[ao]|branc[ao]|cinza|vermelh[ao]|azul|verde|bege)\s*$/i, '');
  return /\/veiculos\/caminhoes\//.test(url) && !/caminh|reboque|\bA\s?1\d0\b/i.test(t) ? t.replace(/^(Direitos sobre )?/, '$1Caminhão ') : t;
}

export function parseDetalhe(html, url, { agora = new Date() } = {}) {
  const id = idDaUrl(url), card = cards.get(id);
  const h = String(html || '');
  const desc = (texto(h).match(/Descri[çc][ãa]o do lote\s+(.*?)\s+(?:Veja tamb[ée]m|Lances\s+;\)|Aviso Legal)/i) || [])[1];
  if (!card || !desc) return null;
  const i = card.pracas.findIndex((p) => Date.parse(p.fim) >= agora);
  const atual = card.pracas[i] || null, prox = i >= 0 ? card.pracas[i + 1] : null;
  const pasta = new RegExp(`(?:https?:)?//cdn\\.grupolance\\.com\\.br/batches/[^"'\\s]*/${id}/[^"'\\s?)]+`, 'g');
  const arq = [...new Set(h.match(pasta) || [])].map((u) => u.replace(/^\/\//, 'https://'));
  const fotos = arq.filter((u) => /\.(jpe?g|png|webp)$/i.test(u) && !/_thumb\./i.test(u));
  const anexos = arq.filter((u) => /\.pdf$/i.test(u)).map((u) => (/edital/i.test(u) ? { tipo: 'edital', nome: 'Edital', url: u } : { tipo: 'documento', nome: 'Documento do lote', url: u }));
  const aval = num((desc.match(/(?:Valor d[ae] )?avalia[çc][ãa]o\s*:?\s*R\$\s*([\d.]+,\d{2})/i) || texto(h).match(/Valor de avalia[çc][ãa]o\s*R\$\s*([\d.]+,\d{2})/i) || [])[1]);
  return {
    titulo: tituloDoCard(card, url),
    cidade: card.cidade, estado: card.estado,
    valor_avaliacao: aval || 0, valor_minimo: atual?.valor || card.valor || 0, valor_minimo_2: prox?.valor || null,
    modalidade: card.judicial ? 'judicial' : 'extrajudicial', area_m2: 0,
    descricao: `${card.titulo}. ${desc}`.slice(0, 8000),
    data_leilao: atual?.fim || null, data_leilao_2: prox?.fim || null,
    link_foto: fotos[0] || null, fotos, link_edital: anexos.find((a) => a.tipo === 'edital')?.url || url, link_matricula: null, anexos,
    encerrado: /encerrad|arrematad|vendid|cancelad|suspens|sustad/i.test(card.situacao) || (card.pracas.length > 0 && !atual),
  };
}
export const montarRow = (url, det, tenant) => ({ ...montarRowDom(url, det, tenant, idDaUrl(url), () => 'outros'), ...(det.fotos?.length ? { fotos: det.fotos } : {}) });
export { checarQualidade };
