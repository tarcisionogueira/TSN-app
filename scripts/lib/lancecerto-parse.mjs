/**
 * PARSER LANCE CERTO LEILÕES (07/12) — www.lancecertoleiloes.com.br, plataforma VIP legada (ASP.NET WebForms).
 * Leiloeiros: Luciano Resende Rodrigues (JUCEPE 315/98), Francisco Doege Esteves Filho (JUCERN 024/11), Marco Túlio
 * Montenegro, Cristiane Barros, Roberta Albuquerque. O grosso de IMÓVEL são os leilões da CAIXA (edital "<ddmmaa>CX",
 * ~1.100 lotes em 07/12: 060127CX com 579, 070127CX com 506) e o TJRN (1 lote por leilão). O resto do site é veículo e
 * sucata (REPASSE, CONSERVADO, SUCATA, PRF, VEIC, PART…), que a enumeração nem abre.
 * Recon de 07/12: das 392 amostras de UF+cidade+área dos leilões CX, 207 (53%) não estavam no acervo; as outras ~168
 * já vinham pela fonte CEF (a reconciliação de gêmeos com a CEF junta as duas).
 *
 * Três níveis:
 *   catálogo  /ajaxhomeLanceCerto/<pág>/0/0/0/0/  → JSON {Home: {LeilaoPaginas}, Leilao: [{Edital, Descricao, Link}]}
 *             (o transporte junta as páginas num JSON só — motor/fetch-lancecerto.mjs)
 *   leilão    /leilao/<edital>  → ~4 MB, ~32 lotes por página, paginação por __doPostBack (sem link)
 *             → o transporte abre o 1º lote: a página do LOTE traz o <select id="ContentPlaceHolder1_drpLote"> com
 *               TODOS os lotes do leilão (579 opções no 060127CX). É dele que sai a lista completa.
 *   lote      /leilao/<edital>/lote/<id>  → spans `ContentPlaceHolder1_lbl*` estáveis (lblCate, lblDataleilao,
 *             lblLanceinicial, lblEndereco, lblCidade "ARAPIRACA (Interior)", lblEstado "ALAGOAS", lblDescricaoImovel,
 *             lblStatus, lblComitente), lnkEdital/lnkMatricula e a galeria `data-lightbox="leilao"`.
 *   O leilão da Caixa NÃO traz avaliação (só o lance inicial): valor_avaliacao = 0. O do TJRN traz lblAvaliacao,
 *   lblProcesso, lblSituacao (ocupação) e as partes.
 */
import { inferirTipo, checarQualidade } from './leilaopro-parse.mjs';
import { num, plaus, montarRowDom, UF_POR_NOME } from './dom-parse-util.mjs';
import { decodificarEntidades, extrairAreaM2 } from '../../api/_texto-imovel.js';
import { normCidade } from './inferir-uf.mjs';
import { matriculaDe, cidadeComAcento, ehTeste } from './leiloar-parse.mjs';
import { cidadeDoTexto } from './leilovia-parse.mjs';
import MUNICIPIOS from '../../api/_municipios.js';

export const BASE = 'https://www.lancecertoleiloes.com.br';
export const TENANTS = {
  lancecerto: { fonte: 'LANCECERTO', leiloeiro: 'Lance Certo Leilões', base: BASE },
};

const limpar = (s) => decodificarEntidades(String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const existe = (uf, nome) => !!uf && Object.prototype.hasOwnProperty.call(MUNICIPIOS, `${uf}|${normCidade(nome)}`);
const span = (h, id) => limpar((h.match(new RegExp(`id="ContentPlaceHolder1_${id}"[^>]*>([\\s\\S]*?)</span>`)) || [])[1]);
const href = (h, id) => { const u = (h.match(new RegExp(`id="ContentPlaceHolder1_${id}"[^>]*href="(https?://[^"]+)"`)) || [])[1]; return u || null; };

// ── Enumeração ───────────────────────────────────────────────────────────────────────────────────
// Leilão que NÃO é de imóvel, pelo texto do card e pelo sufixo do edital (07/12: RE/REPASSE, VE/CONSERVADO, PRF, PRFSU,
// VEIC, SUC, PART/MOTOS, PCFER/SUCATA FERROSA, NFVEIC/VEÍCULOS E MÁQUINAS). Sufixo desconhecido entra: a página do lote
// decide pela categoria (`naoImovel`), e perder um leilão de imóvel novo custa mais que abrir um de carro.
const RE_DESC_NAO_IMOVEL = /repasse|conservad|sucata|ve[íi]culo|\bmotos?\b|m[áa]quina|ferros|caminh|[ôo]nibus|apreendid/i;
const RE_EDITAL_NAO_IMOVEL = /^\d{6,8}(?:RE|VE|VEIC|NFVEIC|PRF|PRFSU|SUC|SU|PART|PCFER|MOT|MAQ)$/i;
export function leilaoDeImovel(l) {
  const ed = String(l?.Edital || '');
  if (!ed || ehTeste(ed) || /^TESTE/i.test(ed)) return false;
  if (RE_EDITAL_NAO_IMOVEL.test(ed)) return false;
  return !RE_DESC_NAO_IMOVEL.test(limpar(l.Descricao));
}

export function extrairUrlsDeEvento(texto, base = BASE) {
  const urls = new Map();
  let j; try { j = JSON.parse(String(texto || '')); } catch { return urls; } // página de leilão/lote: não é o catálogo
  for (const l of Array.isArray(j?.Leilao) ? j.Leilao : []) {
    if (!leilaoDeImovel(l)) continue;
    urls.set(l.Edital, new URL(`/leilao/${encodeURIComponent(l.Edital)}`, base).href);
  }
  return urls;
}

export function extrairUrlsDeLote(html, base = BASE) {
  const h = String(html || '');
  const urls = new Map();
  // A lista completa: o <select> de lotes da página do lote (o transporte entrega essa página no lugar do leilão).
  const ed = span(h, 'lblLeilao');
  const sel = (h.match(/id="ContentPlaceHolder1_drpLote"[^>]*>([\s\S]*?)<\/select>/) || [])[1];
  if (ed && sel) for (const m of sel.matchAll(/value="(\d+)"/g)) urls.set(m[1], new URL(`/leilao/${ed}/lote/${m[1]}`, base).href);
  // Os cards (página do leilão sem lote aberto, ou o leilão ainda sendo loteado). TESTEVIP é o lote de teste da plataforma.
  for (const m of h.matchAll(/href="(?:https?:\/\/www\.lancecertoleiloes\.com\.br|\.\.)?\/leilao\/([A-Za-z0-9]+)\/lote\/(\d+)"/g)) {
    if (/^TESTE/i.test(m[1]) || urls.has(m[2])) continue;
    urls.set(m[2], new URL(`/leilao/${m[1]}/lote/${m[2]}`, base).href);
  }
  return urls;
}
export const idDaUrl = (url) => (String(url).match(/\/lote\/(\d+)\/?$/) || [])[1] || null;
export const editalDaUrl = (url) => (String(url).match(/\/leilao\/([A-Za-z0-9]+)/) || [])[1] || null;

// ── Detalhe ──────────────────────────────────────────────────────────────────────────────────────
// "06/01/2027  10h00" (Brasília) → ISO.
export const dataHora = (s) => {
  const m = String(s || '').match(/(\d{2})\/(\d{2})\/(20\d{2})(?:\s+(\d{1,2})h(\d{2})?)?/);
  return m ? `${m[3]}-${m[2]}-${m[1]}T${String(m[4] || '12').padStart(2, '0')}:${m[5] || '00'}:00-03:00` : null;
};
const ufDoNome = (nome) => UF_POR_NOME[normCidade(nome).replace(/\s+/g, '-')] || (/^[A-Z]{2}$/.test(String(nome || '').trim()) ? String(nome).trim() : null);
const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|\s)([a-zà-ú])/g, (_, a, b) => a + b.toUpperCase())
  .replace(/\b(De|Do|Da|Dos|Das|E)\b/g, (m) => m.toLowerCase());

export function parseDetalhe(html, url, { agora = new Date() } = {}) {
  const h = String(html || '');
  // Não é a página do lote. O lote SUSPENSO (956892, 07/12) vem sem lblLanceinicial e sem cidade/descrição, mas tem o
  // status: é resposta do site (sai como encerrado), não página ilegível.
  if (!/id="ContentPlaceHolder1_lbl(?:Lanceinicial|Status)"/.test(h)) return null;
  const categoria = span(h, 'lblCategoria'); // "IMÓVEIS" / "VEÍCULOS" — a categoria-mãe do leilão
  const tipoSite = span(h, 'lblCate') || span(h, 'lblTitulo1'); // "Casa", "Apartamento", "Terreno"…
  const desc = span(h, 'lblDescricaoImovel');
  const endereco = span(h, 'lblEndereco') || null;
  // O campo corta em 20 caracteres ("CAIXA ECONOMICA FEDE").
  const comitente = span(h, 'lblComitente').replace(/^CAIXA ECON[OÔ]MICA F\w*$/i, 'Caixa Econômica Federal');
  const status = span(h, 'lblStatus');
  const edital = span(h, 'lblLeilao') || editalDaUrl(url) || '';

  // Cidade: o campo ("ARAPIRACA (Interior)"), conferido no IBGE; sem ele, "CIDADE/UF" do começo da descrição.
  const estado = ufDoNome(span(h, 'lblEstado'));
  const cidCampo = span(h, 'lblCidade').replace(/\s*\((?:interior|capital|regi[ãa]o[^)]*)\)\s*$/i, '').trim();
  let cidade = null, uf = estado;
  if (existe(uf, cidCampo)) cidade = cidadeComAcento(cidCampo.toUpperCase(), `${desc} ${endereco || ''}`);
  else { const t = cidadeDoTexto(desc, uf); cidade = t.cidade || null; uf = uf || t.estado || null; }
  if (uf === 'DF' && /bras[íi]lia/i.test(cidade || '')) cidade = 'Brasília';

  // "ARAPIRACA/AL - PLANALTO - CASA, 56,24 M2…": o 2º trecho é o bairro.
  const bairro = (desc.match(/^[^-]{2,60}\/[A-Z]{2}\s+-\s+([^-,]{2,60}?)\s+-\s/) || [])[1] || null;
  const tipo = tipoSite && !/^im[óo]ve(?:l|is)$/i.test(tipoSite) ? titleCase(tipoSite) : 'Imóvel';
  const titulo = `${tipo}${bairro ? ` - ${titleCase(bairro)}` : ''}${cidade ? ` - ${cidade}/${uf}` : ''}`;

  const valor = plaus(num(span(h, 'lblLanceinicial')));
  // Só o judicial (TJRN) traz avaliação, processo, partes e ocupação; o leilão da Caixa publica só o lance inicial.
  const avaliacao = plaus(num(span(h, 'lblAvaliacao')));
  const processo = span(h, 'lblProcesso');
  const situacao = span(h, 'lblSituacao');
  const exequente = span(h, 'lblExequente'), executado = span(h, 'lblExecutado');
  const data = dataHora(span(h, 'lblDataleilao'));
  const fotos = [...new Set([...h.matchAll(/data-lightbox="leilao"\s+href="(https?:\/\/[^"]+)"/g)].map((m) => m[1]))];
  const anexos = [];
  const linkEdital = href(h, 'lnkEdital'), linkMat = href(h, 'lnkMatricula');
  if (linkEdital) anexos.push({ tipo: 'edital', nome: 'Edital', url: linkEdital });
  if (linkMat) anexos.push({ tipo: 'matricula', nome: 'Matrícula', url: linkMat });

  // Categoria-mãe presente e não é imóvel (o leilão de veículo que escapou do filtro do catálogo) → fora.
  const naoImovel = !!categoria && !/im[óo]ve/i.test(categoria);
  const judicial = /TJ|TRT|TRF|JF/i.test(edital.replace(/^\d+/, '')) || /tribunal|vara|justi[çc]a/i.test(comitente);
  const fim = Date.parse(data || '');
  return {
    titulo, cidade, estado: uf, endereco, cep: null,
    naoImovel,
    valor_avaliacao: avaliacao, valor_minimo: valor,
    modalidade: judicial ? 'judicial' : 'extrajudicial',
    area_m2: extrairAreaM2(desc) || 0,
    descricao: [endereco ? `Endereço: ${endereco}` : '', desc, situacao ? `Situação: ${situacao}` : '',
      processo ? `Processo nº ${processo}` : '', exequente ? `Exequente: ${exequente}` : '', executado ? `Executado: ${executado}` : '',
      comitente ? `Comitente: ${comitente}` : '', edital ? `Leilão ${edital}` : '']
      .filter(Boolean).join('\n').slice(0, 8000) || null,
    data_leilao: data, data_leilao_2: null,
    link_foto: fotos[0] || null, fotos,
    link_edital: linkEdital, link_matricula: linkMat, anexos,
    numero_matricula: matriculaDe(desc),
    // "Aberto", "Aguarde", "Em loteamento" seguem; vendido/encerrado/cancelado/suspenso/retirado/condicional saem.
    encerrado: /vendid|encerrad|cancelad|suspens|retirad|arrematad|prejudicad|desert|fechad/i.test(status)
      || (Number.isFinite(fim) && fim < agora),
    suspenso: /suspens/i.test(status), // #687: campo de status do site
    retirado: /retirad/i.test(status),
  };
}

export const montarRow = (url, det, tenant) => {
  const row = montarRowDom(url, det, tenant, idDaUrl(url), inferirTipo);
  if (det.fotos?.length > 1) row.fotos = det.fotos;
  if (det.endereco) row.endereco = det.endereco;
  return row;
};
export { checarQualidade };
