/**
 * Parser puro — FRANCOLEILOES (francoleiloes.com.br). Fonte `dom`, plataforma própria SPA
 * (recon 07/09 e 17/09). A HOME lista os lotes DIRETO, sem catálogo separado (padrão
 * `/lote/<leilao-slug>/<id>/`, confirmado: 48 candidatos batendo esse padrão numa só página) —
 * `<leilao-slug>` se repete entre lotes do mesmo leilão ("leilao-banco-inter" apareceu em pelo
 * menos 7 URLs diferentes na home), então o ID é o `<id>` numérico no final, não o slug.
 *
 * CLOUDFLARE POR SESSÃO, não por IP (17/09) — mesma assinatura já resolvida em JELEILOES e
 * ALBERTOMACEDOLEILOES: a 1ª navegação da sessão (a HOME) sempre passou limpo, com conteúdo
 * real (32 sinais de R$, 48 links de lote reais); só a 2ª+ navegação NA MESMA SESSÃO batia o
 * challenge "Performing security verification". Com `isolarSessao` (contexto novo por
 * página), a página de DETALHE também passou limpo — confirmado com dado real: apartamento em
 * São Paulo/SP, R$6.046.287,22, comissão 5%, endereço completo, matrícula, 6 PDFs. NÃO precisa
 * de Bright Data Scraping Browser nem IP residencial — o achado anterior ("bloqueado") media
 * a 2ª navegação da mesma sessão, não o site.
 *
 * DETALHE (recon 17/09, lote 9728 — Apartamento, São Paulo/SP):
 *   • <title>: "Cidade/UF - Bairro - Tipo com XXXm² <Categoria> em leilão | Franco Leilões";
 *     o MESMO texto aparece solto no corpo (heading), sem o sufixo de categoria/domínio — é
 *     esse trecho solto que vira `titulo`.
 *   • Preço: só "Lance Mínimo: R$ X,XX" (não achei rótulo "Avaliação" separado nesta amostra —
 *     modalidade "Praça Única"; avaliação = mínimo até um recon confirmar 2ª praça em outro
 *     lote — não inventar o que não foi visto).
 *   • Modalidade: NÃO tem rótulo "judicial"/"extrajudicial" no texto do lote — mas o
 *     `<leilao-slug>` da própria URL denuncia (confirmado 2 padrões reais na home:
 *     "leilao-banco-inter" e "leilao-judicial-tjmg") — judicial só quando o slug contém
 *     "judicial", senão extrajudicial (banco/financeira vendendo direto).
 *   • Matrícula: rótulo "Matrícula CNM: 113779" — tem um código entre "Matrícula" e o número
 *     (regex não pode exigir os dois grudados).
 *   • PDFs: `/preview/<uuid>.pdf` e `/download/<uuid>.pdf` são o MESMO documento; usa só `/download/` (dedup).
 */
import { inferirTipo, extrairArea, proximaData, cidadeUF, checarQualidade } from './leilaopro-parse.mjs';
import { num, plaus, textoDe, montarRowDom, fotoDeHtml } from './dom-parse-util.mjs';
import { decodificarEntidades as decodificarHtml } from '../../api/_texto-imovel.js';
import { montarDocumentos } from './docs-do-lote.mjs';
import { lotesDoFeed, ehFeedDegrau } from './degrau-feed.mjs';

export const TENANTS = {
  francoleiloes: { fonte: 'FRANCOLEILOES', leiloeiro: 'Franco Leilões', base: 'https://www.francoleiloes.com.br' },
};

// FEED (15/10): a lista de /proximos_leiloes/ vem por AJAX e não completa no runner; a enumeração usa o
// feed /sitemap.xml (ver lib/degrau-feed.mjs — formato, filtro de abertos e medições).
export function extrairUrlsDeLote(html, base) {
  const txt = String(html || '');
  if (ehFeedDegrau(txt)) return lotesDoFeed(txt, base);
  const urls = new Map();
  for (const m of txt.matchAll(/href=["']([^"']*\/lote\/[a-z0-9-]+\/(\d+))\/?["']/gi)) {
    try { urls.set(m[2], new URL(m[1], base).href); } catch { /* skip */ }
  }
  return urls;
}
export const idDaUrl = url => (String(url).match(/\/lote\/[a-z0-9-]+\/(\d+)/i) || [])[1] || null;

// PDFs — só /download/ (canônico); /preview/ é o MESMO documento. O nome ("Matrícula", "Edital do Leilão") fica no começo do
// <li>, FORA do link, que só diz "Baixar" (24/12: 39 lotes com matrícula e edital gravados como "Documento").
function anexosFranco(html, base) {
  const docs = [];
  const s = String(html || '');
  for (const m of s.matchAll(/href=["']([^"']*\/download\/[^"']+\.pdf[^"']*)["']/gi)) {
    let abs; try { abs = new URL(m[1], base).href; } catch { continue; }
    const li = s.lastIndexOf('<li', m.index);
    const nome = li >= 0 && m.index - li < 4000 ? decodificarHtml(textoDe(s.slice(li, m.index).split(/<a\b/i)[0])) : '';
    docs.push({ url: abs, nome });
  }
  return { ...montarDocumentos(docs), link_foto: fotoDeHtml(html, base) };
}

// O texto da página pode chegar com entidades HTML (&ccedil;, &Agrave;, &ordm;) — o DOM renderizado já decodifica, o
// HTML cru não. Só o necessário para os rótulos e números lidos abaixo.
const ENT = { ccedil: 'ç', Ccedil: 'Ç', atilde: 'ã', Atilde: 'Ã', otilde: 'õ', Otilde: 'Õ', aacute: 'á', Aacute: 'Á', eacute: 'é', Eacute: 'É',
  iacute: 'í', Iacute: 'Í', oacute: 'ó', Oacute: 'Ó', uacute: 'ú', Uacute: 'Ú', agrave: 'à', Agrave: 'À', ecirc: 'ê', Ecirc: 'Ê',
  ocirc: 'ô', Ocirc: 'Ô', acirc: 'â', Acirc: 'Â', ordm: 'º', ordf: 'ª', sup2: '²', ndash: '–', mdash: '—', nbsp: ' ', amp: '&', quot: '"' };
export function decodificarEntidades(s) {
  return String(s || '').replace(/&([a-z0-9]+);/gi, (m, n) => ENT[n] ?? m)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)));
}

export function parseDetalhe(html, url) {
  // Decodificado já aqui (30/11): com "Parna&iacute;ba/SP" o título não casava, ficava nulo, e o tipo saía pela URL
  // ".../lote/..." = terreno — uma casa de 710 m².
  const txt = decodificarEntidades(textoDe(html));

  // Heading solto no corpo: "Cidade/UF - Bairro - Tipo com XXXm²" (o mesmo texto do <title>,
  // sem o sufixo "<Categoria> em leilão | Franco Leilões" que o <title> carrega).
  const mHeading = txt.match(/([A-ZÀ-Ÿ][A-Za-zÀ-ÿ'.\-]+(?:\s+[A-Za-zÀ-ÿ'.\-]+)*\/[A-Z]{2}\s*-\s*[^-]+-\s*[^-]+?com\s*\d+[\d,.]*\s*m[²2])/);
  const titulo = mHeading ? mHeading[1].trim().slice(0, 180) : null;

  const { cidade, estado } = cidadeUF(titulo || '', txt.slice(0, 1500));
  const area = extrairArea(titulo || '', txt.slice(0, 1500));

  const minimoTxt = (txt.match(/Lance\s*M[íi]nimo\s*:?\s*R\$\s*([\d.]+,\d{2})/i) || [])[1];
  let minimo = plaus(num(minimoTxt || ''));
  // Sem rótulo de "Avaliação" separado nesta amostra — praça única, avaliação = mínimo.
  // Se um recon futuro achar 2ª praça (2 valores distintos), a diferença fica pra outro dia.
  let avaliacao = minimo;

  // Modalidade pelo SLUG da própria URL (confirmado: "leilao-banco-inter" vs.
  // "leilao-judicial-tjmg" — a página do lote não cita judicial/extrajudicial no corpo).
  const modalidade = /judicial/i.test(url) ? 'judicial' : 'extrajudicial';

  const mat = (txt.match(/matr[íi]cula[^\d]{0,25}([\d.]{3,})/i) || [])[1] || null;
  const docs = anexosFranco(html, url);

  // DESCRIÇÃO E FORMA DE PAGAMENTO (30/11, #543 — casa no Tamboré 2 do Banco Inter). A aba "Descrição" traz endereço,
  // descrição, "FORMAS DE PAGAMENTO 1 - À vista. 2 - Financiamento: Em 24 a 240 parcelas, sinal de 30%…" e condições.
  // O parser gravava `descricao: null` e a montagem da família cravava `a_vista`: os 294 lotes da Franco saíam à vista,
  // e o relatório projetava compra à vista num imóvel que o banco financia em 240x.
  const mDesc = txt.match(/INFORMA[ÇC][ÕO]ES\s+(Endere[çc]o\s*:[\s\S]{20,4000}?)(?=\s+Google\s+Maps|\s+Aten[çc][ãa]o\s*:|\s+Documentos\s+Matr|$)/i);
  const descricao = mDesc ? mDesc[1].replace(/\s+/g, ' ').trim().slice(0, 8000) : null;
  const blocoPag = (descricao || '').match(/FORMAS?\s+DE\s+PAGAMENTO\s*([\s\S]{0,600}?)(?=\s+CONDI[ÇC][ÕO]ES|$)/i)?.[1] || '';
  const formaPagamento = /financiament|parcelad|\d+\s*(?:x|parcelas)\b/i.test(blocoPag)
    && !/n[ãa]o\s+(?:aceita|h[áa]|[ée]\s+permitid)[^.]{0,20}(?:financiament|parcel)/i.test(blocoPag) ? 'financiado' : null;

  return {
    titulo, cidade, estado,
    valor_avaliacao: avaliacao, valor_minimo: minimo,
    modalidade, area_m2: area,
    descricao,
    ...(formaPagamento ? { forma_pagamento: formaPagamento } : {}),
    data_leilao: proximaData(txt.slice(0, 3000)),
    numero_matricula: mat, ...docs,
    encerrado: /\b(arrematado|vendido|deserto|cancelad[oa]|encerrad[oa]|suspens[oa])\b/i.test(txt.slice(0, 2000)),
  };
}

export const montarRow = (url, det, tenant) => montarRowDom(url, det, tenant, idDaUrl(url), inferirTipo);
export { checarQualidade };
