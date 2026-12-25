/**
 * Parser puro — ROCHALEILOES (rochaleiloes.com.br). Fonte `dom`, plataforma própria (recon
 * 07/09, GitHub Actions). Catálogo real em /imoveis?page=N (paginação confirmada: página 2
 * trouxe lotes DIFERENTES da 1ª — Biguaçu/SC, Loanda/PR, Terra Rica/PR, Videira/SC,
 * Itapema/SC). Detalhe em /lote/<id> — SEM slug (só ID numérico), então título/cidade vêm
 * inteiramente do corpo, não da URL.
 *
 * Rótulo solto, confirmado no lote 43259:
 *   "LOTE RETIRADO
 *    Lance inicial: R$ 3.607.743,75
 *    CURITIBA - PR
 *    LEILÃO ID 6124 / LOTE 1 / IMÓVEL RURAL
 *    Avaliação: R$ 7.215.487,50
 *    1º Leilão: 17/08/2026 - 09:45h - R$ 7.215.487,50
 *    2º Leilão: 08/09/2026 - 09:45h - R$ 3.607.743,75"
 * "LOTE RETIRADO" é um status de desfecho (lote puxado do leilão pelo credor/executado) —
 * conta como encerrado, senão o relatório oferece um lote que não está mais em jogo.
 * Cidade/UF vem em MAIÚSCULA com hífen ("CURITIBA - PR"), formato diferente do "Cidade/UF"
 * usado em outras fontes — por isso o regex próprio em vez de reusar cidadeUFDeSlug/cidadeUF.
 */
import { montarDocumentos } from './docs-do-lote.mjs';
import { decodificarEntidades } from '../../api/_texto-imovel.js';
import { inferirTipo, extrairArea, proximaData, checarQualidade } from './leilaopro-parse.mjs';
import { valorPorRotulo, textoDe, textoComLinhas, titleCase, anexosDeHtml, montarRowDom, cidadeUFBare } from './dom-parse-util.mjs';

export const TENANTS = {
  rocha: { fonte: 'ROCHALEILOES', leiloeiro: 'Rocha Leilões', base: 'https://rochaleiloes.com.br' },
};

export function extrairUrlsDeLote(html, base) {
  const urls = new Map();
  for (const m of String(html || '').matchAll(/href=["']([^"']*\/lote\/(\d+))\/?["']/gi)) {
    try { urls.set(m[2], new URL(m[1], base).href); } catch { /* skip */ }
  }
  return urls;
}
export const idDaUrl = url => (String(url).match(/\/lote\/(\d+)/) || [])[1] || null;

// Os arquivos moram em dois baldes públicos; quem diz qual é a pasta do próprio documento (conferido em 24/12).
const BALDES = { rochaleiloes2: 'portalrocha-files-n-virginia-bucket', rochaleiloes: 'portalrocha-old-files-n-virginia-bucket' };
const doAtributo = (html, nome) => {
  const m = String(html || '').match(new RegExp(`\\s:${nome}="([^"]*)"`));
  if (!m) return null;
  try { return JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')); } catch { return null; } // sem os dados, segue com os links da tela
};
/**
 * DOCUMENTOS PELO NOME (24/12): a tela montada mostra só o link (nome aleatório) e esconde o edital; a página crua traz tudo nos
 * dados do componente — nome ("Matricula", "AVALIAÇÃO"), pasta e o edital do leilão. Devolve null quando os dados não vêm.
 */
export function documentosDaRocha(htmlCru) {
  const leilao = doAtributo(htmlCru, 'leilao'), lote = doAtributo(htmlCru, 'lote');
  if (!leilao && !lote) return null;
  const soUmLote = (String(htmlCru).match(/\s:count_lotes="(\d+)"/) || [])[1] === '1';
  const arq = (d, nome) => {
    const balde = BALDES[String(d?.path || '').split('/')[0]];
    return balde && d.file ? [{ nome: nome || decodificarEntidades(d.nome || ''), url: `https://${balde}.s3.us-east-1.amazonaws.com/${d.path}/${d.file}` }] : [];
  };
  const lista = (x) => (Array.isArray(x) ? x : []).flatMap((d) => arq(d, d?.edital === 1 ? 'Edital' : null));
  const texto = `${lote?.lote_titulo || ''} ${String(lote?.lote_descricao || '').replace(/<[^>]+>/g, ' ')}`;
  const doLote = montarDocumentos(lista(lote?.documentos)); // ligado ao lote: é dele
  const doLeilao = montarDocumentos([...(leilao?.edital ? arq(leilao.edital, 'Edital') : []), ...lista(leilao?.documentos)], { texto, soUmLote });
  const urls = new Set(doLote.anexos.map((a) => a.url));
  const anexos = [...doLote.anexos, ...doLeilao.anexos.filter((a) => !urls.has(a.url))];
  return anexos.length ? { anexos, link_edital: doLote.link_edital || doLeilao.link_edital, link_matricula: doLote.link_matricula || doLeilao.link_matricula } : null;
}

// Situação que o site declara no próprio dado do lote (24/12, lote 43582: `lote_status: "retirado"` com o leilão marcado
// para dali a 4 dias). Lê o CAMPO — a palavra "suspenso" está em toda página, no nome da chave `leilao_suspenso`.
export function situacaoDaRocha(htmlCru) {
  const leilao = doAtributo(htmlCru, 'leilao'), lote = doAtributo(htmlCru, 'lote');
  const status = String(lote?.lote_status || '');
  return {
    retirado: /retirad/i.test(status),
    suspenso: /suspens/i.test(status) || Number(leilao?.leilao_suspenso ?? lote?.leilao?.leilao_suspenso) === 1,
  };
}

function cidadeUFDoTexto(linhas) {
  for (const l of linhas.slice(0, 15)) {
    const m = l.match(/^([A-ZÀ-Ÿ][A-ZÀ-Ÿ ]{2,35})\s*-\s*([A-Z]{2})$/);
    if (m) return { cidade: titleCase(m[1].trim()), estado: m[2] };
  }
  return { cidade: null, estado: null };
}

export function parseDetalhe(html, url) {
  const txt = textoDe(html);
  const linhas = textoComLinhas(html).split('\n');
  // FALLBACK (07/09): a 1ª rodada real mostrou "CIDADE - UF" maiúscula como linha isolada
  // não é universal — 3 de 3 lotes da amostra vieram sem cidade. `cidadeUFBare` (formato
  // "Cidade/UF", com conector interno) pega o que a linha isolada não pegou.
  const doTexto = cidadeUFDoTexto(linhas);
  const bare = (!doTexto.cidade) ? cidadeUFBare(txt) : { cidade: null, estado: null };
  const cidade = doTexto.cidade || bare.cidade;
  const estado = doTexto.estado || bare.estado;

  const retirado = /\bLOTE\s+RETIRADO\b/i.test(txt);
  let avaliacao = valorPorRotulo(txt, /Avalia[çc][ãa]o/i);
  const minimoLance = valorPorRotulo(txt, /Lance\s+inicial/i);
  let minimo = minimoLance || avaliacao;
  if (!avaliacao) avaliacao = minimo;

  const tipoLinha = linhas.find(l => /^(IM[ÓO]VEL|CASA|APARTAMENTO|TERRENO|COMERCIAL)\b/i.test(l)) || '';
  const loteMatch = txt.match(/\bLOTE\s+(\d+)\b/i);
  const titulo = [tipoLinha ? titleCase(tipoLinha) : null, cidade && estado ? `${cidade}/${estado}` : null, loteMatch ? `Lote ${loteMatch[1]}` : null]
    .filter(Boolean).join(' - ').slice(0, 180) || null;

  const area = extrairArea(titulo || '', txt.slice(0, 800));
  const modalidade = /extrajudicial/i.test(txt) ? 'extrajudicial' : 'judicial';
  const mat = (txt.match(/matr[íi]cula\s*(?:n[º°.]?\s*)?([\d.]{3,})/i) || [])[1] || null;
  const docs = anexosDeHtml(html, url);

  return {
    titulo, cidade, estado,
    valor_avaliacao: avaliacao, valor_minimo: minimo,
    modalidade, area_m2: area,
    descricao: null,
    data_leilao: proximaData(txt.slice(0, 3000)),
    numero_matricula: mat, ...docs,
    retirado,
    encerrado: retirado || /\b(arrematado|vendido|deserto|cancelad[oa]|suspens[oa])\b/i.test(txt.slice(0, 2000)),
  };
}

export const montarRow = (url, det, tenant) => montarRowDom(url, det, tenant, idDaUrl(url), inferirTipo);
export { checarQualidade };
