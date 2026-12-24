/**
 * Parser puro — MERCADO BOM VALOR (mercado.bomvalor.com.br). Marketplace da Bom Valor/Vlance: reúne, numa vitrine só,
 * os lotes de imóvel das redes da plataforma (bancos via Reverts, Resale, varas via "bomvalorjudicial", os sites
 * exclusivos de leiloeiro — América, Muniz, Mult, Paulo Tolentino… — e a rede imóveis.io). Pedido do dono em 17/12.
 *
 * Recon 17/12 e 23/12 (pg_net, grátis, sem anti-bot):
 *   • Lista: por volta de 22/12 a busca virou Nuxt e `/busca/segmento/imoveis?perPage=100` passou a responder 400. A página
 *     nova lê a API pública `/api/search/lots?segment=imoveis&limit=100` (100 é o teto aceito): `items[]` (lot_id, title,
 *     category, event, images), `page_info.next_cursor` (vai em `&cursor=`) e `meta.total`. Em 23/12, 5 páginas = 450 de
 *     450 declarados — o total agora prova lista completa (`totalDoCatalogo`).
 *   • URL do lote: a mesma de antes, `/imoveis/<categoria>/<slug>-<ID>`. A lista não a traz; ela é montada de categoria e
 *     título (o site abre pelo ID, com qualquer slug). O ID no fim é o ID MBV — a CHAVE da fonte.
 *   • Lote: `sharedData = { … lote: {JSON} … }` numa linha só, com título, categoria, praças (data, lance inicial),
 *     avaliação (`leilao.vl_avaliacaoempresa`), localização com coordenadas, fotos, anexos (edital/matrícula) e processo.
 *
 * DUAS EXCLUSÕES (para não criar gêmeo do que já entra por outra fonte):
 *   1. ESPELHO DO COMPREI. Os cards da rede `imoveis-in-out` com selo "Compra por Proposta" são anúncios do Comprei
 *      (PGFN) republicados pelo agente: a página diz "A proposta será feita exclusivamente na plataforma web Comprei
 *      (comprei.pgfn.gov.br)". Em 17/12, 160 dos 212 casavam valor+UF com lote ATIVO da fonte COMPREI (181 com qualquer
 *      lote dela). Saem já na lista (`extrairUrlsDeLote` os anota, `urlCandidata` os tira) e, por garantia, na
 *      qualidade (`_espelhoComprei`).
 *   2. LOTE QUE OUTRA FONTE JÁ TRAZ PELO MESMO ID. A Globo Leilões publica parte do acervo com URL
 *      `mercado.bomvalor.com.br/globoleiloes/…-<ID>` e o site exclusivo do Emílio Matos (fonte EMILIOMATOS) com
 *      `emiliomatosleiloes.com.br/…/imoveis/<cat>/<slug>-<ID>` — o MESMO ID MBV (17/12: 16 e 30 dos 232 lidos). O
 *      wrapper lê esses IDs (só os ativos) e os entrega a `definirIdsJaColetados`; lote com ID ali não é lido aqui.
 */
import { inferirTipo, checarQualidade as checarBase } from './leilaopro-parse.mjs';
import { montarRowDom, titleCase, UFS, UF_POR_NOME } from './dom-parse-util.mjs';
import { decodificarEntidades, extrairAreaM2, numeroMatriculaDoTexto } from '../../api/_texto-imovel.js';
import { normCidade } from './inferir-uf.mjs';
import MUNICIPIOS from '../../api/_municipios.js';

export const BASE = 'https://mercado.bomvalor.com.br';
export const CATALOGO = '/api/search/lots?segment=imoveis&limit=100';
export const CATALOGO_VEICULOS = '/api/search/lots?segment=veiculos&limit=100';
export const TENANTS = {
  mercadobomvalor: { fonte: 'MERCADOBOMVALOR', leiloeiro: 'Bom Valor', base: BASE, catalogo: CATALOGO },
};

export const idDaUrl = (url) => (String(url || '').match(/-(\d{4,8})(?:[/?#]|$)/) || [])[1] || null;

// Estado do processo (uma rodada = um processo): IDs que a lista mostrou como espelho do Comprei e IDs que outra
// fonte já coleta. São conjuntos, não cache: só dizem "não leia este".
const espelhosComprei = new Set();
// Lote que a API ainda lista muito depois de encerrado (23/12: 6 de um leilão de 23/11, a página responde 404 "Lote não
// encontrado"). Uma semana de folga: praça que acabou de passar pode ganhar outra, e quem decide é a página do lote.
const vencidosNaLista = new Set();
const FOLGA_VENCIDO_MS = 7 * 864e5;
let idsJaColetados = new Set();
export function definirIdsJaColetados(ids) { idsJaColetados = new Set([...ids].map(String)); }
export const ehEspelhoComprei = (id) => espelhosComprei.has(String(id));

// Como o site escreve: "Terreno A.T. 596 m² - Setor Suleste, Cachoeira Dourada/GO" → terreno-a-t-596-m-setor-suleste-….
const slug = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function listaJson(txt) {
  try { const j = JSON.parse(String(txt || '')); return Array.isArray(j?.items) ? j : null; } catch (e) {
    console.warn(`[mercadobomvalor] lista ilegível (a API de busca mudou?): ${String(e?.message || e).slice(0, 80)}`);
    return null;
  }
}

/** Lista (JSON) → Map id → url. Anota os espelhos do Comprei (rede imoveis-in-out + evento "Compra por Proposta"). */
export function extrairUrlsDeLote(txt, _base, agora = Date.now()) {
  const out = new Map();
  for (const it of listaJson(txt)?.items || []) {
    if (!/^\d{4,8}$/.test(String(it?.lot_id ?? ''))) continue;
    const id = String(it.lot_id);
    out.set(id, `${BASE}/${/ve[íi]culo/i.test(it.segment || '') ? 'veiculos' : 'imoveis'}/${slug(it.category) || 'imovel'}/${slug(it.title) || 'lote'}-${id}`);
    if (Date.parse(it.ends_at) < agora - FOLGA_VENCIDO_MS) vencidosNaLista.add(id);
    const rede = (String(it.images?.[0] || '').match(/cloudfront\.net\/public\/([a-z0-9-]+)\//) || [])[1];
    if (rede === 'imoveis-in-out' && /compra por proposta/i.test(it.event || '')) espelhosComprei.add(id);
  }
  return out;
}

/** URL da próxima página, ou null quando a lista acabou. */
export function proximaPagina(txt, urlCatalogo) {
  const cursor = listaJson(txt)?.page_info?.next_cursor;
  return cursor ? `${urlCatalogo}&cursor=${encodeURIComponent(cursor)}` : null;
}

/** Quantos imóveis o site declara (`meta.total`), ou null. */
export function totalDoCatalogo(txt) {
  const t = listaJson(txt)?.meta?.total;
  return Number.isInteger(t) ? t : null;
}

/** Filtro de URL do motor: fora o espelho do Comprei, o vencido e o que Globo Leilões/Emílio Matos já trazem. */
export function urlCandidata(url) {
  const id = idDaUrl(url);
  return !!id && !espelhosComprei.has(id) && !vencidosNaLista.has(id) && !idsJaColetados.has(id);
}

/** O JSON do lote embutido em `sharedData` (uma linha). null = não achou / ilegível. */
export function loteJson(html) {
  const linha = (String(html || '').match(/^\s*lote:\s*(\{.*\}),?\s*$/m) || [])[1];
  if (!linha) return null;
  try { return JSON.parse(linha); } catch (e) { console.warn(`[mercadobomvalor] JSON do lote ilegível: ${String(e?.message || e).slice(0, 80)}`); return null; }
}

const n = (v) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? x : 0; };
const textoHtml = (s) => decodificarEntidades(String(s || '').replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n').replace(/<[^>]+>/g, ' '))
  .replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();

// Nome do município como o IBGE o escreve, ou null. Tolera o apóstrofo que a plataforma perde ("Itaporanga dAjuda").
function municipio(cidade, uf) {
  if (!cidade || !uf) return null;
  for (const c of [cidade, String(cidade).replace(/\bd([AEIOUÁÉÍÓÚ])/g, "d'$1")]) {
    if (Object.prototype.hasOwnProperty.call(MUNICIPIOS, `${uf}|${normCidade(c)}`)) return /[a-zà-ÿ]/.test(c) ? c.trim() : titleCase(c.trim());
  }
  return null;
}
const ufDe = (s) => {
  const t = String(s || '').trim();
  if (UFS.has(t.toUpperCase()) && t.length === 2) return t.toUpperCase();
  return UF_POR_NOME[t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, '-')] || null;
};
// DF é um município só (Brasília); a plataforma escreve "Brasilia", "Gama-DF", "Taguatinga".
// "Apto A.U. 203,15 m² - Boa Viagem, Recife/PE" → Recife/PE; "TERRENO EM ARAQUARI/SANTA CATARINA" → Araquari/SC.
function cidadeDoTitulo(t) {
  if (/(?:[-/\s]DF\b|\bDistrito Federal\b)/.test(String(t || ''))) return { cidade: 'Brasília', estado: 'DF' };
  const m = String(t || '').match(/([A-Za-zÀ-ÿ' .-]+)\/([A-Za-zÀ-ÿ ]+?)\s*$/);
  const uf = m && ufDe(m[2]);
  if (!uf) return null;
  const pedacos = m[1].split(/\s+-\s+|,\s*/).pop().trim().split(/\s+/);
  // "TERRENO EM ARAQUARI": tira palavras do início até sobrar um município.
  for (let i = 0; i < pedacos.length; i++) { const c = municipio(pedacos.slice(i).join(' '), uf); if (c) return { cidade: c, estado: uf }; }
  return null;
}

// "qua., 07 de abr. de 2027, 08:00" → "08:00"; dt "2027-04-07" → ISO com -03:00.
const horaDe = (display) => (String(display || '').match(/(\d{1,2}):(\d{2})\s*$/) || []).slice(1, 3);
function dataPraca(p) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p?.dt || ''))) return null;
  const [hh = '00', mm = '00'] = horaDe(p.dt_encerramento_display);
  return `${p.dt}T${hh.padStart(2, '0')}:${mm}:00-03:00`;
}

// Status do lote que encerram a venda. "Em Pregão"/"Aberto" seguem; o resto se decide pela data.
// TIPO PELA CATEGORIA DA PLATAFORMA (17/12): "Lote Residencial" saía casa pelo "residenc" do inferirTipo. A categoria é
// dado estruturado do lote — vale antes do texto. Categoria desconhecida: cai no título.
const TIPO_POR_CATEGORIA = [
  [/^apartamento|cobertura|kitnet|flat/i, 'apartamento'],
  [/fazenda|s[íi]tio|ch[áa]cara|rural/i, 'rural'],
  [/^(?:lote|terreno|gleba|[áa]rea)\b/i, 'terreno'],
  [/^(?:casa|sobrado|pr[ée]dio residencial)/i, 'casa'],
  [/sala|conjunto|loja|galp[ãa]o|pr[ée]dio|comercial|industrial|escrit[óo]rio|hotel|posto/i, 'comercial'],
];
export const tipoDaCategoria = (c) => (TIPO_POR_CATEGORIA.find(([re]) => re.test(String(c || '').trim())) || [])[1] || null;

const RE_STATUS_FIM = /vendid|arrematad|encerrad|cancelad|suspens|retirad|finalizad|sem licitante|desert|prejudicad|n[ãa]o vendid|condicional/i;

export function parseDetalhe(html, url, { agora = new Date() } = {}) {
  const l = loteJson(html);
  if (!l?.id) return null;
  const L = l.leilao || {};
  const id = String(l.id);
  const pracas = (Array.isArray(l.pracas) ? l.pracas : []).filter((p) => p?.dt).sort((a, b) => (a.nu_praca ?? 0) - (b.nu_praca ?? 0));
  const datas = pracas.map(dataPraca);
  const fimUltima = datas.filter(Boolean).pop() || null;
  // Praça vigente = a primeira que ainda não passou (com 2 praças, depois da 1ª vale a 2ª).
  const iVig = Math.max(0, datas.findIndex((d) => d && Date.parse(d) >= agora.getTime()));
  const vig = pracas[iVig] || {};
  const lanceVig = n(vig.vl_lanceinicial) || n(l.vl_lanceinicial) || n(L.vl_lanceinicial);
  // `vl_avaliacaoempresa` é do EVENTO: em evento de vários lotes ela não é deste (Copa Energia 17/12: dois terrenos com
  // a mesma "avaliação" de R$ 14 mi, um deles com lance ACIMA dela). Só vale em evento de lote único e se não for menor
  // que o lance; senão, com duas praças, a 1ª praça é a avaliação; senão fica desconhecida (0).
  const loteUnico = !Array.isArray(L.lotes) || L.lotes.length <= 1;
  const avEvento = loteUnico && n(L.vl_avaliacaoempresa) >= lanceVig ? n(L.vl_avaliacaoempresa) : 0;
  const avaliacao = avEvento || (pracas.length >= 2 ? n(pracas[0].vl_lanceinicial) : 0);
  const loc = l.vistoria?.localizacao || {};
  const titulo = String(l.nm_titulo || '').replace(/\s+/g, ' ').trim();
  const cidLoc = municipio(loc.nm_cidade, loc.nm_estado);
  const local = (loc.nm_estado === 'DF' ? { cidade: 'Brasília', estado: 'DF' } : null)
    || (cidLoc ? { cidade: cidLoc, estado: loc.nm_estado } : null)
    || cidadeDoTitulo(titulo) || { cidade: null, estado: /^[A-Z]{2}$/.test(loc.nm_estado || '') ? loc.nm_estado : null };
  const lat = Number(loc.pt_coordenadas?.lat), lon = Number(loc.pt_coordenadas?.lon);
  const coordOk = lat < 6 && lat > -34 && lon < -28 && lon > -74 && lat !== 0 && lon !== 0;
  const descricao = textoHtml(l.nm_descricao);
  const onus = textoHtml(l.vistoria?.nm_onus);
  const anexos = (Array.isArray(l.anexos) ? l.anexos : []).filter((a) => /^https?:\/\//.test(a?.nm_url || '')).map((a) => ({
    tipo: /edital/i.test(a.nm) ? 'edital' : /matr[íi]cula/i.test(a.nm) ? 'matricula' : /laudo|avalia/i.test(a.nm) ? 'laudo' : 'documento',
    nome: String(a.nm || 'Documento').trim(), url: a.nm_url,
  }));
  // 24/12: as condições de venda são um PDF do LEILÃO (`leilao.condicao`), fora da lista de anexos do lote.
  const condicoes = L.condicao?.url_pathcartoriocomprova;
  if (/^https?:\/\/.+\.pdf$/i.test(condicoes || '')) anexos.push({ tipo: 'regras', nome: 'Condições de venda do leilão', url: condicoes });
  const fotos = [...new Set((Array.isArray(l.fotos) ? l.fotos : []).filter((f) => /^https?:\/\//.test(String(f))))];
  const rede = String(L.nm_rede || l.nm_rede_rota || '');
  const tipoLeilao = `${L.nm_statusleilao || ''} ${L.titulo_tipoleilao || ''}`;
  const judicial = !!l.judicial || /tribunal|justi[çc]a|vara\b|judicial/i.test(tipoLeilao);
  const proposta = !!(vig.bn_envioproposta || vig.bn_vendadireta || L.bn_vendadireta === 1 || L.bn_envioproposta === true)
    || /proposta|compra imediata|venda direta/i.test(`${tipoLeilao} ${L.nm_statustipoleilao || ''}`);
  const espelhoComprei = rede === 'imoveis-in-out' && /comprei\.pgfn\.gov\.br/i.test(String(html || ''));
  const statusLote = String(l.nm_statuslote || '');
  const encerrado = RE_STATUS_FIM.test(statusLote) || (fimUltima ? Date.parse(fimUltima) < agora.getTime() : false);
  const leiloeiro = String(L.nome_leiloeiro || '').trim() || null;
  const textoAll = `${titulo}\n${descricao}`;
  return {
    id,
    titulo: titulo.slice(0, 200) || null,
    cidade: local.cidade, estado: local.estado,
    bairro: String(loc.nm_bairro || '').trim() || null,
    endereco: String(loc.nm_endereco || '').trim() || null,
    latitude: coordOk ? lat : null, longitude: coordOk ? lon : null,
    valor_avaliacao: avaliacao, valor_minimo: lanceVig,
    valor_minimo_2: pracas.length >= 2 && iVig === 0 ? (n(pracas[1].vl_lanceinicial) || null) : null,
    modalidade: judicial ? 'judicial' : proposta ? 'venda_direta' : 'extrajudicial',
    // Título primeiro: "A.T. 5.000 m²" / "A.T. 14,22 ha" é a área do bem; a descrição traz também área construída.
    area_m2: extrairAreaM2(titulo) || extrairAreaM2(descricao) || 0,
    descricao: [descricao, onus && `Ônus: ${onus}`, L.nm_statusleilao && `Evento: ${L.nm_statusleilao}.`].filter(Boolean).join('\n\n').slice(0, 8000) || null,
    data_leilao: datas[iVig] || null,
    data_leilao_2: pracas.length >= 2 && iVig === 0 ? datas[1] : null,
    link_foto: fotos[0] || null,
    fotos,
    link_edital: anexos.find((a) => a.tipo === 'edital')?.url || null,
    link_matricula: anexos.find((a) => a.tipo === 'matricula')?.url || null,
    anexos,
    numero_matricula: numeroMatriculaDoTexto(textoAll) || null,
    numero_processo: String(l.judicial?.nu_processo || '').trim() || (onus.match(/Processo:\s*([\d.\-/]{15,30})/i) || [])[1] || null,
    leiloeiro,
    categoria: l.categoria?.nm_categoria || null,
    tipo: tipoDaCategoria(l.categoria?.nm_categoria),
    naoImovel: !!l.segmento?.nm_segmento && !/im[óo]ve/i.test(l.segmento.nm_segmento),
    espelhoComprei,
    encerrado,
  };
}

// ── VEÍCULOS (23/12, pedido do dono) ──────────────────────────────────────────────────────────
// A cidade só vem no texto ("Localização: Rua Uruguai, nº 853, …, Americana/SP"); STRC é o setor de cargas de Brasília,
// onde fica o depósito do leiloeiro do TRT-10.
export function cidadeDaDescricao(texto) {
  const t = String(texto || '');
  for (const m of t.matchAll(/([A-Za-zÀ-ÿ' ]{3,40})\s*[/–-]\s*([A-Z]{2})\b/g)) {
    if (!UFS.has(m[2])) continue;
    const c = municipio(m[1].trim(), m[2]);
    if (c) return { cidade: c, estado: m[2] };
  }
  return /\bSTRC\b/.test(t) ? { cidade: 'Brasília', estado: 'DF' } : null;
}

const RE_CATEGORIA_MOTO = /trail|motocicl|\bmoto\b|scooter|custom|naked|street|ciclomotor/i;
/** Título limpo para o leitor de marca/modelo: sem a placa no meio, e com "Motocicleta" quando só a categoria diz. */
export function tituloDeVeiculo(titulo, categoria) {
  const t = String(titulo || '').replace(/[,\s]*(?:de\s+)?placa\s+[A-Z]{3}[\s-]?\d[A-Z0-9]\d{2}(?:\s*\/\s*[A-Z]{2})?/i, '')
    .replace(/\bc\/\s*/gi, 'com ')
    .replace(/,\s*(?:diesel|gasolina|flex|[áa]lcool|etanol)\s*$/i, '')
    .replace(/^ram(?=\s+\d{4}\b)/i, 'DODGE RAM').replace(/(\d{4})\/\s+(\d{4})/, '$1/$2').replace(/\s+/g, ' ').trim();
  return RE_CATEGORIA_MOTO.test(categoria || '') && !/moto/i.test(t) ? `Motocicleta ${t}` : t;
}

export function parseDetalheVeiculo(html, url, opts) {
  const det = parseDetalhe(html, url, opts?.agora ? opts : undefined);
  if (!det) return null;
  const local = det.cidade ? null : cidadeDaDescricao(det.descricao);
  return { ...det, ...(local || {}), titulo: tituloDeVeiculo(det.titulo, det.categoria) };
}

export function montarRow(url, det, tenant) {
  const row = {
    ...montarRowDom(url, { ...det, titulo: det.titulo }, tenant, det.id || idDaUrl(url), (t, u) => det.tipo || inferirTipo(t, u)),
    leiloeiro: det.leiloeiro || tenant.leiloeiro,
    bairro: det.bairro, endereco: det.endereco,
    ...(det.latitude != null ? { latitude: det.latitude, longitude: det.longitude, geocod_nivel: 'endereco' } : {}),
    numero_processo: det.numero_processo,
    valor_minimo_2: det.valor_minimo_2,
    ...(det.fotos?.length ? { fotos: det.fotos } : {}),
  };
  // Fora das chaves enumeráveis: não vai no upsert, só avisa a qualidade.
  if (det.espelhoComprei) Object.defineProperty(row, '_espelhoComprei', { value: true });
  return row;
}

export function checarQualidade(row, opts) {
  if (row?._espelhoComprei) return { ok: false, faltando: ['fora_do_acervo'], descartar: true, motivo: 'espelho do Comprei (PGFN) — já coletado pela fonte COMPREI' };
  return checarBase(row, opts);
}
