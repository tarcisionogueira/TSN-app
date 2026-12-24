/**
 * Parser puro — família "Suporte Leilões", 3º TEMPLATE (leilaobrasil.com.br / lutheroleiloes.com.br).
 * ═══════════════════════════════════════════════════════════════════════════════════════════
 * NÃO é o mesmo template do JELEILOES/KLEILOES (`/imoveis?page=N`, tabela de rótulos —
 * ver jeleiloes-parse.mjs) nem o `/buscador?categoria=2` do SUEDPETER/LIDER (SUPORTE_TENANTS
 * em scraper-puppeteer.mjs). É um 3º front-end da MESMA infra (confirmado 19/09 por
 * `static.suporteleiloes.com.br` no CDN de fotos/documentos e `arrematante.<dominio>/#/cadastro`
 * — subdomínio idêntico nos dois tenants).
 *
 * ⚠️ HISTÓRIA — 3ª INVESTIGAÇÃO DESTE SITE, E AS 2 ANTERIORES MEDIRAM A COISA ERRADA (forma
 * nº10 do CLAUDE.md). 20/08: chamado de "Cloudflare" achando que precisava de Bright Data pra
 * passar um desafio. 19/09 (mais cedo): testado contra `/buscador?categoria=2` — a rota do
 * template ERRADO (SUEDPETER/LIDER) — devolveu 0 `article.lote-main` e foi registrado como
 * "DESCARTADO, confirmado de novo". **Nenhuma das duas vezes o site foi realmente bloqueado**:
 * plain `fetch()` do GitHub Actions (sem proxy, sem Bright Data) devolve 200 com HTML completo
 * em toda rota testada nesta 3ª investigação (5 rodadas de recon, mesmo dia) — a home, os
 * lotes de detalhe, tudo server-rendered, sem Cloudflare, sem challenge.
 *
 * ESTRUTURA REAL (recon 19/09):
 *   • CATÁLOGO: a HOME (`/`) lista TODOS os anúncios ativos direto — confirmado ~230 links
 *     únicos `/eventos/leilao/<id-evento>/<slug>/lote` num fetch só. Não há sitemap.xml,
 *     `/eventos`, `/leiloes`, `/imoveis`, `/busca` (todos 404) — a HOME É o catálogo.
 *   • Cada link de listagem REDIRECIONA (fetch com redirect:'follow' resolve sozinho) pro
 *     lote de detalhe real: `/eventos/leilao/<slug-do-imovel>/lote/<id-lote>/<slug-do-imovel>`.
 *     Ex.: `/eventos/leilao/4408/predio-.../lote` → `/eventos/leilao/predio-.../lote/23842/predio-...`.
 *   • JSON EMBUTIDO — o achado que torna este parser robusto (não é regex sobre texto solto):
 *     a página do lote tem `<script>var lote = {...};</script>` com um objeto JSON completo
 *     (json_encode do backend, cru — não escapado como string, então dá pra isolar o `<script>`
 *     que contém "valorAvaliacao" e fazer JSON.parse direto). Estrutura (lote 24171, golden
 *     record do recon):
 *       lote.{id, descricao, valorAvaliacao, valorInicial, valorInicial2, valorMinimo,
 *             dataFechamento{date,...}, numero, status}
 *       lote.bem.{descricao, siteTitulo, siteDescricao(HTML com "Matrícula nº X" embutido),
 *                 endereco, numero, bairro, cidade, uf, cep, tipo{id,codigo,nome},
 *                 comitente{pessoa{name}}, image{full{url},thumb{url}}, arquivos[{url,...}],
 *                 areaEdificada, areaTerreno, processoNumero, processoVara, processoComarca}
 *       lote.leilao.{id, slug, codigo, titulo, judicial(bool!), praca, documentos[{url,...}],
 *                    leiloeiro{nome,uf,matricula}, dataProximoLeilao{date}, dataFimPraca1/2{date},
 *                    _urls{auditorio, edital}}
 *   • Sem __NEXT_DATA__, sem ld+json — só este `var lote`.
 *   • Fallback (site muda o formato / `var lote` some): rótulos em HTML cru já confirmados —
 *     `<strong>Cidade - UF</strong>...<span>Endereço</span>`, "Matrícula nº X" na descrição,
 *     "Tipo" + `<p>Judicial</p>`, EDITAL como PDF/DOCX em `static.suporteleiloes.com.br`.
 */
import { inferirTipo, extrairArea, checarQualidade } from './leilaopro-parse.mjs';
// Reaproveita o extrator de endereço já validado sobre texto de matrícula (api/_registro-
// matricula.js, usado por scripts/enriquecer-cartorio-matricula.mjs): mesma heurística
// "situado(a) na/no/à <logradouro>", testada contra dado real. Reuso é mais seguro que
// escrever um regex novo — e aplicado só sobre `descTexto` (bem.siteDescricao/descricao, o
// texto DO IMÓVEL), nunca sobre a página inteira: por construção não pode capturar o
// endereço do ESCRITÓRIO do leiloeiro (que vive no rodapé/chrome da página, fora do `bem`) —
// exatamente a armadilha documentada em 17/09 (extrairIdentidadeTexto).
import { extrairEnderecoMatricula } from '../../api/_registro-matricula.js';
import { montarDocumentos, docsDoHtml } from './docs-do-lote.mjs';
import { somaAreasMultiBem, avaliacaoAtualizadaDoTexto, numeroMatriculaDoTexto } from '../../api/_texto-imovel.js';

export const TENANTS = {
  leilaobrasil: { fonte: 'LEILAOBRASIL', leiloeiro: 'Leilão Brasil', base: 'https://www.leilaobrasil.com.br' },
  luthero: { fonte: 'LUTHERO', leiloeiro: 'Luthero Leilões', base: 'https://lutheroleiloes.com.br' },
  // 26/10 (junta, PB/RN): o Atlântico estava "fora" porque o /buscador?categoria=2 do template antigo da Suporte vinha
  // vazio — mas a home é ESTE template (/eventos/leilao/<id>/<slug>/lote): os 2 imóveis da home (terreno em Alto
  // Parnaíba/MA, evento 270; residencial em Baraúna/PB, evento 500) são os 2 links que extrairUrlsDeLote acha (100%).
  // esleiloes.com.br NÃO entra: lá os eventos são multi-lote (/eventos/leilao/<id>/<slug> sem /lote) e só 1 dos 4 cai
  // neste caminho — a cobertura ficaria < 90%.
  // 24/12: IBEC (MS) — a home lista os eventos neste mesmo template (/eventos/leilao/<id>/<slug>/lote).
  ibec: { fonte: 'IBECLEILOES', leiloeiro: 'IBEC Leilões', base: 'https://www.ibecleiloes.com.br' },
  atlantico: { fonte: 'ATLANTICOLEILOES', leiloeiro: 'Atlântico Leilões', base: 'https://atlanticoleiloes.com.br' },
};

const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const plaus = v => (v >= 1000 && v <= 500_000_000) ? v : 0;

// A HOME lista os anúncios direto — link de listagem que REDIRECIONA pro lote de detalhe.
export function extrairUrlsDeLote(html, base) {
  const urls = new Map();
  for (const m of String(html || '').matchAll(/href=["'](\/eventos\/leilao\/(\d+)\/[^"']+\/lote)["']/gi)) {
    try { urls.set(m[2], new URL(m[1], base).href); } catch { /* skip */ }
  }
  return urls;
}

// A URL FINAL (pós-redirect) tem o id do LOTE: /eventos/leilao/<slug>/lote/<ID>/<slug>.
// Se por algum motivo a URL ainda for a de listagem (redirect não resolveu), cai pro id do evento.
export function idDaUrl(url) {
  const s = String(url);
  return (s.match(/\/lote\/(\d+)(?:\/|$)/) || [])[1]
    || (s.match(/\/eventos\/leilao\/(\d+)\//) || [])[1]
    || null;
}

function stripHtml(s) {
  return String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
}

// Isola o <script> com "var lote = {...};" e faz JSON.parse — NUNCA lança; null é o sinal de
// "não achei" pra quem chama cair no fallback de regex sobre HTML cru.
export function extrairJsonLote(html) {
  const h = String(html || '');
  for (const m of h.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (!m[1].includes('valorAvaliacao')) continue;
    const mv = m[1].match(/var\s+lote\s*=\s*(\{[\s\S]*\});/);
    if (!mv) continue;
    try { return JSON.parse(mv[1]); } catch { return null; }
  }
  return null;
}

export const dataDe = obj => (obj && obj.date) ? obj.date.slice(0, 10) : null;
// Data COM HORA no fuso de Brasília (06/10): `data_leilao_2` é timestamptz — gravar só o dia viraria
// meia-noite UTC (21h da véspera em Brasília). O JSON traz "2026-11-13 10:25:00.000000" (horário local).
export const tsDe = obj => {
  const m = String(obj?.date || '').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/);
  return m ? `${m[1]}T${m[2]}:00-03:00` : null;
};

const MAPA_TIPO = {
  apartamento: 'apartamento', apartamentos: 'apartamento',
  casa: 'casa', casas: 'casa', sobrado: 'casa',
  terreno: 'terreno', terrenos: 'terreno', lote: 'terreno',
  comercial: 'comercial', sala: 'comercial', loja: 'comercial', galpao: 'comercial', predio: 'comercial', predios: 'comercial',
  rural: 'rural', fazenda: 'rural', sitio: 'rural', chacara: 'rural',
};
const semAcento = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Fallback de rótulo em HTML cru (site mudou / var lote sumiu) — padrões confirmados no recon.
function parseDetalheFallback(html, url) {
  const txt = stripHtml(html);
  const mCidUf = html.match(/<strong>([^<]{2,60})\s*-\s*([A-Z]{2})<\/strong>\s*(?:<[^>]+>\s*)*<span>([^<]{3,150})<\/span>/i);
  const cidade = mCidUf ? mCidUf[1].trim() : null;
  const estado = mCidUf ? mCidUf[2].toUpperCase() : null;
  const endereco = mCidUf ? mCidUf[3].trim() : null;
  const titulo = (html.match(/<h1[^>]*>([^<]+)<\/h1>/i) || [])[1]?.trim() || null;
  const matricula = numeroMatriculaDoTexto(txt);
  const avaliacao = plaus(num((txt.match(/Avalia[çc][ãa]o\s*R\$\s*([\d.]+,\d{2})/i) || [])[1]?.replace(/\./g, '').replace(',', '.')));
  const mEdital = html.match(/href=["']([^"']*static\.suporteleiloes\.com\.br[^"']*\.(?:pdf|docx)[^"']*)["']/i);
  const tipoTxt = (txt.match(/Tipo\s*[:\n]?\s*([A-Za-zà-ú]+)/i) || [])[1] || '';
  const judicial = /\bJudicial\b/i.test(txt) && !/Extrajudicial/i.test(txt.slice(0, (txt.search(/\bJudicial\b/i)) + 20));
  return {
    titulo, cidade, estado, endereco,
    valor_avaliacao: avaliacao, valor_minimo: avaliacao,
    area_m2: extrairArea(txt) || 0,
    // 20/09 (pedido do dono: descrição completa, como o leiloeiro publica).
    descricao: txt.slice(0, 8000) || null,
    numero_matricula: matricula,
    link_edital: mEdital ? mEdital[1] : null,
    link_foto: null,
    data_leilao: null,
    modalidade: judicial ? 'judicial' : 'extrajudicial',
    tipo_hint: tipoTxt,
    leiloeiro_nome: null,
  };
}

// 24/12: a página lista matrícula, laudo e certidões do bem; o leitor guardava só o edital e gravava `anexos: []` fixo.
export function parseDetalhe(html, url) {
  const det = lerLote(html, url);
  if (!det) return det;
  const d = montarDocumentos(docsDoHtml(html));
  return { ...det, anexos: d.anexos, link_edital: det.link_edital || d.link_edital, link_matricula: d.link_matricula };
}

function lerLote(html, url) {
  const lote = extrairJsonLote(html);
  // IBEC (24/12): o `bem` com título, cidade e foto vem dentro do resumo do leilão (`leilao.stats.lote.bem`). Só vale se for o MESMO lote.
  const doResumo = lote?.leilao?.stats?.lote;
  if (lote && !lote.bem && doResumo?.bem?.siteTitulo && doResumo.id === lote.id) return parseLoteObj({ ...lote, bem: { ...doResumo.bem, descricao: lote.descricao || doResumo.bem.siteTitulo } });
  if (lote && !lote.bem && lote.descricao && lote.leilao) return parseLoteObj({ ...lote, bem: bemDaPagina(lote, html) });
  if (!lote || !lote.bem) return parseDetalheFallback(html, url);
  return parseLoteObj(lote);
}

// ATLÂNTICO (26/10): o `var lote` deste front NÃO tem `bem` (as chaves param em lote.descricao/leilao). O título
// diz o lugar no fim ("…, Centro, Baraúna - PB", "Terreno em Alto Parnaíba - MA") e a foto do bem está na página
// (static.suporteleiloes…/bens/<id>/arquivos/<x>.jpg). Monta o `bem` mínimo com isso; o resto segue o caminho comum.
export function bemDaPagina(lote, html) {
  const titulo = String(lote.descricao || '').trim();
  const fim = titulo.match(/^(.*?)\s*[-/]\s*([A-Z]{2})\s*$/);
  const lugar = fim ? fim[1].split(/,|\s+em\s+/i).pop().trim() : '';
  const m = fim && /^[A-Za-zÀ-ÿ' ]{2,40}$/.test(lugar) ? [null, lugar, fim[2]] : null;
  const fotos = [...String(html || '').replace(/\\\//g, '/').matchAll(/https?:\/\/static\.suporteleiloes\.com(?:\.br)?\/[^"'\s)]+\/bens\/\d+\/arquivos\/[^"'\s)]+\.(?:jpe?g|png|webp)/gi)].map((x) => x[0]);
  return { siteTitulo: titulo, descricao: titulo, cidade: m ? m[1].trim() : null, uf: m ? m[2] : null, image: null, arquivos: fotos.map((url) => ({ url })) };
}

// O objeto `lote` da infra Suporte Leilões, já decodificado — exportado (13/10) porque o
// e-leiloes (front Nuxt, `__NUXT_DATA__`) entrega o MESMO objeto por outro caminho.
export function parseLoteObj(lote) {
  const bem = lote.bem || {};
  const leilao = lote.leilao || {};
  const descTexto = stripHtml(bem.siteDescricao || bem.descricao || '');
  // A da UNIDADE, não a do prédio citada antes dela (04/10, Santo Amaro: 393.715 × 460.206).
  const matricula = numeroMatriculaDoTexto(descTexto);
  const titulo = bem.siteTitulo || bem.descricao || leilao.titulo || null;
  // `bem.endereco`/`bem.numero` existem no schema mas vêm VAZIOS na maioria dos lotes reais
  // (medido 20/09: 0/209 ativos com endereço, apesar do campo existir na estrutura do JSON —
  // o backend do site simplesmente não preenche pra boa parte dos anúncios judiciais).
  // Fallback: extrai do TEXTO da descrição (`descTexto`, escopo do `bem` — nunca a página
  // inteira) com a mesma heurística já usada pra matrícula em PDF. Best-effort: null quando
  // não casar, sem inventar.
  const enderecoTxt = (!bem.endereco && !bem.numero) ? extrairEnderecoMatricula(descTexto) : null;
  const endereco = [bem.endereco, bem.numero].filter(Boolean).join(', ') || enderecoTxt?.logradouro || null;
  const bairro = bem.bairro || enderecoTxt?.bairro || null;
  // Lote com VÁRIOS BENS (28/09, Embu-Guaçu: 2 terrenos): o campo estruturado traz a área e a
  // avaliação ORIGINAL do 1º bem (1.303 m², R$ 11.700 de 2005). A descrição traz a soma e a
  // avaliação atualizada (2.503 m², R$ 66.650,75) — é o que o arrematante leva e o que vale.
  const multiBem = somaAreasMultiBem(descTexto);
  const avaliacao = avaliacaoAtualizadaDoTexto(descTexto) || plaus(num(lote.valorAvaliacao ?? bem.valorAvaliacao));
  // ATLÂNTICO (26/10): `valorMinimo` e `valorAvaliacao` vêm 0 e o lance de abertura está em `valorInicial` (90.000 /
  // 45.000 na 2ª). Só entra quando o mínimo veio vazio — LEILAOBRASIL/LUTHERO preenchem valorMinimo e não mudam.
  const minimo = plaus(num(lote.valorMinimo ?? bem.valorMinimo)) || plaus(num(lote.valorInicial)) || avaliacao;
  const linkEdital = leilao?._urls?.edital
    || (Array.isArray(leilao.documentos) ? leilao.documentos[0]?.url : null)
    || (Array.isArray(bem.arquivos) ? bem.arquivos[0]?.url : null)
    || null;
  // Sem `bem.image` (Atlântico, 26/10), a foto mora em `bem.arquivos` (…/bens/<id>/arquivos/<x>.jpg).
  const fotoArquivo = (Array.isArray(bem?.arquivos) ? bem.arquivos : []).map((a) => a?.url || a?.full?.url || '')
    .find((u) => /^https?:\/\/.+\.(?:jpe?g|png|webp)(?:\?|$)/i.test(u)) || null;
  const linkFoto = bem?.image?.full?.url || bem?.image?.thumb?.url || fotoArquivo || null;
  const dataLeilao = dataDe(leilao.dataProximoLeilao) || dataDe(leilao.dataFimPraca2) || dataDe(leilao.dataFimPraca1) || dataDe(lote.dataFechamento);
  // 2ª PRAÇA (06/10): o JSON sempre trouxe `dataFimPraca2` e `valorInicial2`, mas o row gravava
  // data_leilao_2: null fixo — 155 de 155 lotes ativos sem a 2ª praça, que é a MAIS BARATA (achado
  // pelo invariante data_edital_recuou_prazo, LEILAOBRASIL 3801: site "1º fecha 13/10 · 2º fecha
  // 13/11"). Só vale quando é uma praça DISTINTA e posterior à data já gravada em data_leilao.
  const fimP2 = tsDe(leilao.dataFimPraca2);
  const dataLeilao2 = fimP2 && dataLeilao && fimP2.slice(0, 10) > dataLeilao ? fimP2 : null;
  const minimo2 = dataLeilao2 ? plaus(num(lote.valorInicial2)) : 0;
  const modalidade = leilao.judicial === true ? 'judicial' : (leilao.judicial === false ? 'extrajudicial' : 'judicial');

  return {
    titulo, cidade: bem.cidade || null, estado: bem.uf || null, endereco, bairro,
    valor_avaliacao: avaliacao, valor_minimo: minimo,
    area_m2: multiBem?.soma || num(bem.areaEdificada) || num(bem.areaTerreno) || extrairArea(descTexto) || 0,
    // 20/09 (pedido do dono: descrição completa, como o leiloeiro publica) — descTexto é o
    // texto real de bem.siteDescricao, sem limite útil de trazer inteiro (coluna `text`).
    descricao: descTexto.slice(0, 8000) || null,
    numero_matricula: matricula,
    link_edital: linkEdital, link_foto: linkFoto,
    data_leilao: dataLeilao,
    data_leilao_2: dataLeilao2,
    valor_minimo_2: minimo2 && minimo2 !== minimo ? minimo2 : null,
    modalidade,
    tipo_hint: bem?.tipo?.nome || bem?.tipo?.codigo || '',
    leiloeiro_nome: leilao?.leiloeiro?.nome || null,
  };
}

export function montarRow(url, det, tenant) {
  const va = det.valor_avaliacao || 0, vm = det.valor_minimo || 0;
  const tipoChave = semAcento(det.tipo_hint).replace(/s$/, '');
  const tipo = MAPA_TIPO[semAcento(det.tipo_hint)] || MAPA_TIPO[tipoChave] || inferirTipo(det.titulo || '', url);
  const id = idDaUrl(url);
  return {
    fonte: tenant.fonte, fonte_id: `${tenant.fonte.toLowerCase()}_${id}`,
    titulo: det.titulo || `Imóvel ${tenant.leiloeiro} ${id}`,
    tipo, modalidade: det.modalidade,
    cidade: det.cidade || null, estado: det.estado || null,
    // CAUSA RAIZ do endereço vazio (20/09): `parseDetalhe()` já CALCULA `det.endereco`/
    // `det.bairro` (do JSON estruturado ou, quando vazio, do texto da descrição — ver
    // extrairEnderecoMatricula acima), mas esta função nunca os copiava pro row salvo —
    // o dado existia em memória e era descartado aqui. 0/209 ativos com endereço até 20/09.
    endereco: det.endereco || null, bairro: det.bairro || null,
    valor_avaliacao: va, valor_minimo: vm, area_m2: det.area_m2 || 0,
    descricao: det.descricao || null,
    link_edital: det.link_edital || url, url_lote: url, link_foto: det.link_foto || null,
    numero_matricula: det.numero_matricula || null, link_matricula: det.link_matricula || null,
    anexos: det.anexos || [],
    leiloeiro: det.leiloeiro_nome || tenant.leiloeiro,
    data_leilao: det.data_leilao || null, data_leilao_2: det.data_leilao_2 || null,
    valor_minimo_2: det.valor_minimo_2 || null,
    forma_pagamento: 'a_vista',
    ativo: true,
    viavel: va > 0 ? (1 - vm / va) >= 0.3 : null,
    score_viabilidade: va > 0 ? Math.min(100, Math.round((1 - vm / va) * 150)) : 30,
    desconto_percentual: va > 0 ? Math.round((1 - vm / va) * 100) : null,
    atualizado_em: new Date().toISOString(),
  };
}

export { checarQualidade };
