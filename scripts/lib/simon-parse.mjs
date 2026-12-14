/**
 * Parser puro — SIMONLEILOES (simonleiloes.com.br). Fonte `dom`, plataforma própria (recon
 * 07/09). Catálogo confirmado em /leiloes/imoveis ("62 oportunidades encontradas", texto
 * repetido por lote: "RECEBENDO LANCES / Imóvel Rural / Matos Costa/SC / 1º leilão: DATA /
 * Lance inicial: R$ X / 2º leilão: DATA / Lance inicial: R$ Y / Comitente / Leilão S-NNN").
 * Paginação NÃO confirmada ao vivo (`pagina` é ponto de partida, mesma convenção da maioria
 * das fontes desta base).
 *
 * DETALHE (/lotes/<slug>, sem ID separado — o slug já é o identificador) tem fraseado
 * INFORMAL, não rótulo limpo: "Sendo o lote avaliado em R$ 450.000,00" (e, quando o lote tem
 * mais de uma construção, repete: "avaliada em R$ 750.000,00" para a segunda). O recon só
 * capturou os 1ºs 2500 de 7854 chars da página — não deu pra confirmar se "Lance inicial"/
 * datas de praça aparecem mais adiante; o parser tenta achá-los com janela larga e cai para
 * avaliação=mínimo se não achar (honesto, não inventa desconto).
 */
import { inferirTipo, extrairArea, proximaData, checarQualidade } from './leilaopro-parse.mjs';
import { num, plaus, textoDe, tituloDeSlug, anexosDeHtml, montarRowDom, cidadeUFBare } from './dom-parse-util.mjs';

export const TENANTS = {
  simon: { fonte: 'SIMONLEILOES', leiloeiro: 'Simon Leilões', base: 'https://simonleiloes.com.br' },
};

export function extrairUrlsDeLote(html, base) {
  const urls = new Map();
  for (const m of String(html || '').matchAll(/href=["'](\/lotes\/([a-z0-9][a-z0-9-]{4,}))\/?["']/gi)) {
    try { urls.set(m[2], new URL(m[1], base).href); } catch { /* skip */ }
  }
  return urls;
}
export const idDaUrl = url => (String(url).match(/\/lotes\/([a-z0-9-]+)/i) || [])[1] || null;

// 14/12: o detalhe é Next.js e traz o LOTE INTEIRO em JSON (payload RSC, aspas escapadas). Antes disto o parser lia o
// texto: modalidade por /extrajudicial/ solto (lote do TJPR saía extrajudicial), só a 1ª data (a 2ª praça e o lance
// dela sumiam) e "suspenso" só nos 2.000 primeiros caracteres (5 lotes suspensos seguiam ativos). Medido em 15 lotes.
export function loteDoJson(html, slug) {
  if (!slug) return null;
  const h = String(html || '').replace(/\\"/g, '"');
  const i = h.indexOf(`"slug":"${slug}"`);
  if (i < 0) return null;
  let fim = h.indexOf('"previous":', i);
  if (fim < 0 || fim - i > 80000) fim = i + 80000;
  const seg = h.slice(i, fim);
  const pracas = [...(((seg.match(/"leiloes":\[([^\]]*)\]/) || [])[1]) || '').matchAll(/\{[^{}]*\}/g)]
    .map(m => { try { return JSON.parse(m[0]); } catch { return null; } /* objeto truncado: praça ignorada */ })
    .filter(p => p && p.data)
    .sort((a, b) => (a.instancia || 0) - (b.instancia || 0));
  // As fotos do lote são o `imagens` colado no `vendedor`. Sem colchete dentro da lista: lote com `imagens: null`
  // casava com a lista de OUTRO objeto adiante (o logo do tribunal virava foto — medido em 13254 e 13330).
  const fotos = [...(((seg.match(/"imagens":\[([^[\]]*)\],"vendedor"/) || [])[1]) || '').matchAll(/"url":"(https:[^"]+)"/g)].map(m => m[1]);
  const bool = k => (seg.match(new RegExp(`"${k}":(true|false)`)) || [])[1] === 'true';
  return {
    pracas, fotos,
    genero: (seg.match(/"genero":"([^"]*)"/) || [])[1] || null,
    suspenso: bool('suspenso'), vendido: bool('vendido'), finalizado: bool('finalizado'),
  };
}

// Dia local (America/Sao_Paulo) de um ISO com fuso: "2026-12-17T10:30:00.000-03:00" → "2026-12-17".
const diaLocal = iso => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t - 3 * 3600e3).toISOString().slice(0, 10) : null; };

export function parseDetalhe(html, url) {
  const txt = textoDe(html);
  const slug = idDaUrl(url) || '';
  const js = loteDoJson(html, slug);

  // "avaliad[oa] em R$ X" — pega a 1ª ocorrência (lote principal; construções extras vêm depois).
  let avaliacao = plaus(num((txt.match(/avaliad[oa]\s+em\s+R\$\s*([\d.]+,\d{2})/i) || [])[1]));
  // Janela larga: não sabemos se "Lance inicial"/praça está perto do rótulo de avaliação
  // nesta plataforma (o recon não alcançou essa parte da página).
  const minimoRe = /Lance\s*inicial[^]{0,300}?R\$\s*([\d.]+,\d{2})/i;
  let minimo = plaus(num((txt.match(minimoRe) || [])[1]));
  // GUARDA (07/09, achado na 1ª rodada real): janela de 300 chars é larga o bastante pra
  // pular do fim da avaliação deste lote e pegar um "Lance inicial" de OUTRO lugar da página
  // (carrossel de relacionados, FAQ). Sintoma visto: mínimo MAIOR que avaliação (desconto
  // negativo) — fisicamente impossível num leilão de deságio. Nesse caso o valor não é
  // confiável; cai pra avaliação (nunca inventa um número, só descarta o que não bate).
  if (minimo && avaliacao && minimo > avaliacao) minimo = avaliacao;
  if (!minimo) minimo = avaliacao;
  if (!avaliacao) avaliacao = minimo;

  const titulo = tituloDeSlug(slug);
  const { cidade, estado } = cidadeUFBare(txt);
  const area = extrairArea(titulo || '', txt.slice(0, 1500));
  const modalidade = /extrajudicial/i.test(txt) ? 'extrajudicial' : /judicial|processo\s*n/i.test(txt) ? 'judicial' : 'extrajudicial';
  const mat = (txt.match(/matr[íi]cula\s*(?:n[º°.]?\s*)?([\d.]{3,})/i) || [])[1] || null;
  const docs = anexosDeHtml(html, url);

  const det = {
    titulo, cidade, estado,
    valor_avaliacao: avaliacao, valor_minimo: minimo,
    modalidade, area_m2: area,
    descricao: null,
    data_leilao: proximaData(txt.slice(0, 4000)),
    numero_matricula: mat, ...docs,
    encerrado: /\b(arrematado|vendido|deserto|cancelad[oa]|suspens[oa])\b/i.test(txt.slice(0, 2000)),
  };
  if (!js) return det;   // página sem o JSON do lote: fica a leitura do texto, como antes

  // Praças: a vigente (`atual`, ou a 1ª não finalizada) dá o lance mínimo; a seguinte vira a 2ª.
  const [p1, p2] = js.pracas;
  const vig = js.pracas.find(p => p.atual) || js.pracas.find(p => !p.finalizado) || js.pracas[js.pracas.length - 1];
  if (p1) det.data_leilao = diaLocal(p1.data) || det.data_leilao;
  if (p2) det.data_leilao_2 = p2.data;
  const aval = plaus(Number(vig?.valor_avaliacao || p1?.valor_avaliacao) || null);
  const lance = plaus(Number(vig?.lance) || null);
  if (aval) det.valor_avaliacao = aval;
  if (lance) det.valor_minimo = aval && lance > aval ? aval : lance;
  if (!det.valor_avaliacao) det.valor_avaliacao = det.valor_minimo;
  const seguinte = vig && js.pracas.find(p => (p.instancia || 0) > (vig.instancia || 0));
  const l2 = plaus(Number(seguinte?.lance) || null);
  if (l2 && (!det.valor_avaliacao || l2 <= det.valor_avaliacao)) det.valor_minimo_2 = l2;
  if (js.genero) det.modalidade = /extra/i.test(js.genero) ? 'extrajudicial' : /judicial/i.test(js.genero) ? 'judicial' : det.modalidade;
  // O JSON manda na foto: `imagens: null` = o site não tem foto (o anexosDeHtml pegava o logo do tribunal).
  det.link_foto = js.fotos[0] || null;
  det.suspenso = js.suspenso;   // o runner tira suspenso na hora, sem a janela de proposta do sem lance
  det.encerrado = js.suspenso || js.vendido || (js.finalizado && js.pracas.length > 0 && js.pracas.every(p => p.finalizado));
  return det;
}

export const montarRow = (url, det, tenant) => {
  const row = montarRowDom(url, det, tenant, idDaUrl(url), inferirTipo);
  if (det.valor_minimo_2) row.valor_minimo_2 = det.valor_minimo_2;
  return row;
};
export { checarQualidade };
