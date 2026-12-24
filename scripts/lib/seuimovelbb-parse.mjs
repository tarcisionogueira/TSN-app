/**
 * Parser puro — SEU IMÓVEL BB (seuimovelbb.com.br, portal oficial de venda dos imóveis do Banco do Brasil). 24/12.
 *
 *   • Catálogo: POST /catalogo devolve JSON { imoveis: total, lista: HTML de 50 cards } (transporte em
 *     motor/fetch-seuimovelbb.mjs, que junta as páginas num JSON só: { total, cards }). 24/12: 225, todos VENDA DIRETA.
 *     Os DOIS rótulos ("Leilão - ID" e "Venda direta - ID") vêm sempre no card; o que não vale traz a classe `d-none`.
 *   • Página do imóvel: valor, descrição (matrícula, cidade, ocupação), fotos e o botão "Saiba mais", que leva à
 *     operadora da venda (Escritório de Leilões, leiloeira Carla Umino), em um de dois sites:
 *       lancenoleilao.com.br/loteVendaDireta.php?idLote=N  → JÁ coletado pela GESTAOLEILOES (`gestao_N`): 138 de 225;
 *       escritoriodeleiloes.com.br/lote-venda-direta/id/N  → site novo, nenhum lote no acervo: 87 de 225.
 *     A página da operadora no 2º caso traz endereço, matrícula e condições de venda em PDF.
 */
import { inferirTipo, checarQualidade as checarBase } from './leilaopro-parse.mjs';
import { num, titleCase, montarRowDom } from './dom-parse-util.mjs';
import { decodificarEntidades, extrairAreaM2, numeroMatriculaDoTexto } from '../../api/_texto-imovel.js';

const BASE = 'https://www.seuimovelbb.com.br';
export const TENANTS = {
  seuimovelbb: { fonte: 'SEUIMOVELBB', leiloeiro: 'Seu Imóvel BB (Banco do Brasil)', base: BASE },
};
// Anúncio de teste da operadora (24/12): matrícula "7777", "Cartório de Rondônia" e o texto do condomínio Mirage I, de GO.
const IDS_DE_TESTE = new Set(['202020']);

const texto = (h) => decodificarEntidades(String(h || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

export const idDaUrl = (url) => (String(url).match(/\/imovel\/id\/(\d+)/) || [])[1] || null;

// Cards do catálogo lidos na enumeração: o tipo ("Casa", "Prédio") só existe no card.
const cardsVistos = new Map();
export function lerCard(html) {
  const id = idDaUrl((html.match(/href="(\/imovel\/id\/\d+)"/) || [])[1]);
  if (!id) return null;
  const visivel = (rotulo) => new RegExp(`class="leilao(?![^"]*d-none)[^"]*"[^>]*>(?:<[^>]+>|\\s|&nbsp;)*${rotulo}`, 'i').test(html);
  const local = texto((html.match(/class="localidade">([\s\S]*?)<\/div>/) || [])[1]).match(/^(.+?)\s*[-,]\s*([A-Z]{2})$/);
  return {
    id,
    tipo: texto((html.match(/class="tipo">([\s\S]*?)<\/div>/) || [])[1]) || null,
    // Alguns cards trazem a cidade em caixa alta ("CIDADE OCIDENTAL - GO").
    cidade: local ? (local[1] === local[1].toUpperCase() ? titleCase(local[1].toLowerCase()) : local[1]) : null, estado: local ? local[2] : null,
    valor: num((html.match(/class="valor">\s*R\$\s*([\d.]+,\d{2})/) || [])[1]),
    vendaDireta: visivel('Venda direta'), leilao: visivel('Leil[ãa]o'),
  };
}

function catalogo(txt) {
  try { const j = JSON.parse(String(txt || '')); return Array.isArray(j?.cards) ? j : null; }
  catch (e) { console.warn(`[seuimovelbb] catálogo não é JSON: ${String(e?.message || e).slice(0, 80)}`); return null; }
}
export function extrairUrlsDeLote(txt, base = BASE) {
  const out = new Map();
  for (const h of catalogo(txt)?.cards || []) {
    const c = lerCard(h);
    if (!c) continue;
    cardsVistos.set(c.id, c);
    out.set(c.id, `${base}/imovel/id/${c.id}`);
  }
  return out;
}
export const totalDoCatalogo = (txt) => { const j = catalogo(txt); return j ? Number(j.total) || null : null; };

/** Botão "Saiba mais": URL da operadora da venda. */
export const urlDoParceiro = (html) => decodificarEntidades((String(html).match(/_redirecionar\('(https?:\/\/[^']+)'\)/) || [])[1] || '') || null;

/** Página da operadora (escritoriodeleiloes.com.br): endereço, situação e PDFs. */
export function lerParceiro(html, url) {
  const h = String(html || '');
  const docs = new Map();
  for (const m of h.matchAll(/href="(\/anexo-lote\/[^"]+|\/leilao-anexo\/id\/\d+\/documento\/\d+)"/g)) {
    const abs = new URL(decodificarEntidades(m[1]), url).href; // codifica espaço e acento do nome do arquivo
    if (docs.has(abs)) continue;
    const nome = m[1].startsWith('/anexo-lote/') ? decodeURIComponent(abs.split('/').pop()) : 'Condições de venda';
    docs.set(abs, { tipo: /matr[íi]cula/i.test(nome) ? 'matricula' : /edital|condi[çc]/i.test(nome) ? 'edital' : 'outro', nome: nome.replace(/\.pdf$/i, ''), url: abs });
  }
  const endereco = texto((h.match(/<strong>\s*Endere[çc]o:\s*<\/strong>([\s\S]*?)<\/div>/i) || [])[1]);
  // O rótulo da situação é o primeiro "Status" da ficha; sem ele não se afirma nada.
  const status = texto((h.match(/Status\s*<\/[^>]+>([\s\S]{0,200}?)<\/(?:div|span|p|strong)>/i) || [])[1]);
  return { endereco: endereco || null, status: status || null, anexos: [...docs.values()] };
}

export function detalheDaPagina(html, url, { card = null, parceiro = null } = {}) {
  const h = String(html || '');
  const descricao = texto((h.match(/Descri[çc][ãa]o<\/h4>\s*<div[^>]*>([\s\S]*?)<\/div>/i) || [])[1]);
  const valor = num((h.match(/class="numero[^"]*">\s*R\$\s*([\d.]+,\d{2})/) || [])[1]) || card?.valor || null;
  if (!descricao || !valor) return null; // não é a página do imóvel: "não li", nunca lote vazio
  const id = idDaUrl(url);
  const fotos = [...new Set([...h.matchAll(new RegExp(`/imagem/imovel/${id}_\\d+\\.\\w+`, 'g'))].map((m) => new URL(m[0], url).href))];
  const idBB = (descricao.match(/^ID\s*(\d+)/i) || [])[1] || null;
  const locacao = /locad[oa]s?\s+ao\s+BANCO/i.test(descricao);
  // "Prédio" não diz o uso; o texto diz ("Prédio Comercial"). Rural vem só da descrição.
  const tipoTxt = /im[óo]vel\s+rural/i.test(descricao) ? 'Imóvel rural' : card?.tipo || (/pr[ée]dio/i.test(descricao) ? 'Prédio comercial' : /apartamento/i.test(descricao) ? 'Apartamento' : /\bcasa\b|resid[êe]nci/i.test(descricao) ? 'Casa' : 'Imóvel');
  const tipo = /^pr[ée]dio$/i.test(tipoTxt) ? 'Prédio comercial' : tipoTxt;
  const { cidade = null, estado = null } = card || {};
  const anexos = parceiro?.anexos || [];
  const link = (t) => anexos.find((a) => a.tipo === t)?.url || null;
  return {
    titulo: [tipo, cidade && `${cidade}/${estado}`].filter(Boolean).join(' - ') + (locacao ? ' (venda com locação ao BB)' : ''),
    cidade, estado, endereco: parceiro?.endereco || null,
    valor_avaliacao: null, valor_minimo: valor,
    modalidade: 'venda_direta',
    area_m2: extrairAreaM2(descricao) || 0,
    descricao: descricao.slice(0, 8000),
    data_leilao: null, data_leilao_2: null,
    link_foto: fotos[0] || null, fotos,
    link_edital: link('edital') || urlDoParceiro(h) || url,
    link_matricula: link('matricula'), anexos,
    numero_matricula: numeroMatriculaDoTexto(descricao) || null,
    idLoteLance: (urlDoParceiro(h)?.match(/lancenoleilao\.com\.br\/.*idLote=(\d+)/i) || [])[1] || null,
    encerrado: IDS_DE_TESTE.has(idBB) || /encerrad|vendid|arrematad|suspens|cancelad/i.test(parceiro?.status || ''),
  };
}

export async function parseDetalhe(html, url, { fetchFonte } = {}) {
  const card = cardsVistos.get(idDaUrl(url)) || null;
  // Só venda direta foi vista (24/12). Se o portal passar a listar LEILÃO, a data está noutro formato: não inventar.
  if (card && !card.vendaDireta) return null;
  const up = urlDoParceiro(html);
  let parceiro = null;
  if (up && /(^|\.)escritoriodeleiloes\.com\.br$/i.test(new URL(up).hostname) && fetchFonte) {
    const r = await fetchFonte(up, { semBD: true });
    if (r?.html) parceiro = lerParceiro(r.html, up);
    else console.log(`   [SEUIMOVELBB] ${idDaUrl(url)}: página da operadora não abriu (${r?.via || 'sem motivo'}) — segue sem matrícula/endereço`);
  }
  return detalheDaPagina(html, url, { card, parceiro });
}

export const montarRow = (url, det, tenant) => {
  const row = {
    ...montarRowDom(url, det, tenant, idDaUrl(url), inferirTipo),
    endereco: det.endereco || null,
    ...(det.fotos?.length ? { fotos: det.fotos } : {}),
  };
  // Fora do upsert (não enumerável): só serve ao gate de repetido, abaixo.
  if (det.idLoteLance) Object.defineProperty(row, '_idLoteLance', { value: det.idLoteLance, enumerable: false });
  return row;
};

// O MESMO lote pela operadora: quem já está ATIVO como `gestao_<idLote>` não entra de novo. Conjunto carregado pelo
// transporte. `null` = não consegui ler o banco: trata TODOS os do Lance no Leilão como repetidos (na dúvida não duplica).
let ativosGestao = null;
export const definirAtivosGestao = (ids) => { ativosGestao = ids ? new Set(ids) : null; };
export function checarQualidade(row, opts) {
  const id = row?._idLoteLance;
  if (id && (!ativosGestao || ativosGestao.has(`gestao_${id}`))) {
    return { ok: false, faltando: ['ja_coletado'], descartar: true, motivo: `já no acervo pela operadora (gestao_${id})` };
  }
  return checarBase(row, opts);
}
