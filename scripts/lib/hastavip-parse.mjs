/**
 * PARSER rede HASTA VIP (07/12) — sites próprios de leiloeiros montados pela VIP Leilões (Instagram "hastavip_leiloes"),
 * cujos lotes vivem no portal www.leilaovip.com.br. A fonte VIP (scraper-puppeteer.mjs) percorre a AGENDA do portal, e
 * os leilões destes leiloeiros não estão nela (/leilao/<id> do portal responde 404). Retriagem de 07/12: nenhum lote
 * de Erico Sobral nem de Tassiana Menezes estava no acervo, salvo 2 que também aparecem na agenda (vip_23844/23845 —
 * a reconciliação de gêmeos entre leiloeiros junta: mesma UF, cidade, valores e área).
 *
 * Três níveis:
 *   home do site         → leilões  /leilao/<id>  ou  "/leilao/<id> - (02)" (2ª praça; o sufixo faz parte do caminho)
 *   leilão               → lotes    /lote/<slug>-<id>  ou  /leilao/<ev>/lote/<id>  (o id do lote é o último número)
 *   lote                 → o site responde 302 para o PORTAL (/externo/<id>), que só mostra o anúncio depois de passar
 *                          por /canal (cookie `__CBCanal`). Quem faz isso é o transporte próprio (motor/fetch-hastavip.mjs);
 *                          aqui chega o HTML do anúncio: /evento/anuncio/<slug>-<anuncioId>.
 *
 * O anúncio é server-rendered e tem classes estáveis (12 de 12 amostras em 07/12):
 *   bloco `an-desc`: pares rótulo (`an-descitm`) → valores (`an-descitm-fll`): "Data" | "1º Leilão" | "2º Leilão" |
 *     "Venda Direta" → data + valor; "Categoria"; "Avaliação" (nem sempre — sem ela, na judicial a 1ª praça é a avaliação)
 *   `an-end` endereço · `an-cty` "Cidade: X Estado: UF" · `an-pro` processo · `an-lei` leiloeiro · `an-obs` o texto do bem
 *   `an-document` anexos (Edital, Avaliação, Matrícula…) · `carousel-item` fotos · `data-bind-situacaoNome` status
 */
import { inferirTipo, checarQualidade } from './leilaopro-parse.mjs';
import { num, plaus, montarRowDom } from './dom-parse-util.mjs';
import { decodificarEntidades, extrairAreaM2 } from '../../api/_texto-imovel.js';
import { normCidade } from './inferir-uf.mjs';
import { tipoDoTexto, matriculaDe, cidadeComAcento, ehTeste } from './leiloar-parse.mjs';
import { cidadeDoTexto } from './leilovia-parse.mjs';
import MUNICIPIOS from '../../api/_municipios.js';

export const PORTAL = 'https://www.leilaovip.com.br';

export const TENANTS = {
  ericosobral: { fonte: 'ERICOSOBRAL', leiloeiro: 'Erico Sobral (JUCEPI 15/2015)', base: 'https://www.ericosobral.com.br' },
  tassiana: { fonte: 'TASSIANAMENEZES', leiloeiro: 'Tassiana Menezes (JUCERJA 216 / JUCEMA 040/2023)', base: 'https://www.tassianamenezes.com.br' },
};

const limpar = (s) => decodificarEntidades(String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const existe = (uf, nome) => !!uf && Object.prototype.hasOwnProperty.call(MUNICIPIOS, `${uf}|${normCidade(nome)}`);

// ── Enumeração ───────────────────────────────────────────────────────────────────────────────────
export function extrairUrlsDeEvento(html, base) {
  const urls = new Map();
  for (const m of String(html || '').matchAll(/href=["']\/leilao\/(\d+)([^"']*)["']/gi)) {
    if (urls.has(m[1])) continue; // o mesmo leilão aparece em mais de um card
    // "/leilao/87201 - (02)": sem o sufixo o site responde 302 para a home.
    urls.set(m[1], new URL(`/leilao/${encodeURI(`${m[1]}${decodificarEntidades(m[2])}`)}`, base).href);
  }
  return urls;
}

export function extrairUrlsDeLote(html, base) {
  const urls = new Map();
  // 3 formas (07/12): /lote/<slug>-<id> · /leilao/87275/lote/<id> · "/leilao/87197 - (02)/lote/<id>" (sufixo da 2ª praça)
  for (const m of String(html || '').matchAll(/href=["'](\/(?:lote\/([a-z0-9-]*?)-?|leilao\/[^"'/]+\/lote\/)(\d+))["']/gi)) {
    if (ehTeste(m[2] || '') || urls.has(m[3])) continue;
    urls.set(m[3], new URL(m[1], base).href);
  }
  return urls;
}
export const idDaUrl = (url) => (String(url).match(/\/lote\/(?:[^/]*?-)?(\d+)\/?$/) || [])[1] || null;
// Caminho do anúncio no portal (é para onde o site manda). O transporte segue os redirecionamentos com o cookie.
export const urlPortal = (url) => { const id = idDaUrl(url); return id ? `${PORTAL}/externo/${id}` : null; };

// ── Detalhe ──────────────────────────────────────────────────────────────────────────────────────
// "11/12/2026 10:00" (Brasília) → ISO.
const dataHora = (s) => {
  const m = String(s || '').match(/(\d{2})\/(\d{2})\/(20\d{2})(?:\s+(\d{2}):(\d{2}))?/);
  return m ? `${m[3]}-${m[2]}-${m[1]}T${m[4] || '12'}:${m[5] || '00'}:00-03:00` : null;
};

// Bloco `an-desc` em pares: rótulo → valores que vêm depois dele até o próximo rótulo.
export function blocoDescricao(h) {
  const i = h.indexOf('class="an-desc"');
  if (i < 0) return [];
  const bloco = h.slice(i, h.indexOf('</div>', i));
  const pares = [];
  for (const m of bloco.matchAll(/<span class="(an-descitm[a-z-]*)">([\s\S]*?)<\/span>/g)) {
    const t = limpar(m[2]);
    if (m[1] === 'an-descitm') pares.push({ rotulo: t, valores: [] });
    else if (pares.length) pares.at(-1).valores.push(t);
  }
  return pares;
}

const TIPO_ANEXO = [[/edital/i, 'edital'], [/matr[íi]cula/i, 'matricula'], [/laudo|avalia/i, 'laudo']];
// Categoria do portal que NÃO é imóvel ("Pesados", "Leves", "Motos", "Diversos"…). Na dúvida decide o texto do bem.
const CATEGORIA_IMOVEL = /im[óo]vel|terreno|casa|apartamento|sala|loja|galp[ãa]o|pr[ée]dio|rural|urbano|fazenda|s[íi]tio|ch[áa]cara|comercial|residencial|lote|[áa]rea/i;

export function parseDetalhe(html, url, { agora = new Date() } = {}) {
  const h = String(html || '');
  if (!/class="an-desc"/.test(h)) return null; // não é o anúncio (portal mudou, ou parou no /canal)
  const pares = blocoDescricao(h);
  const val = (re) => pares.find((p) => re.test(p.rotulo))?.valores || [];

  // Praças, na ordem em que o portal lista. "Venda Direta" não tem data: fica aberta até o status dizer outra coisa.
  const pracas = pares.filter((p) => /^(?:\d+\s*º\s*Leil|Data$|Venda Direta)/i.test(p.rotulo)).map((p) => ({
    data: dataHora(p.valores.find((v) => /\d{2}\/\d{2}\/\d{4}/.test(v))),
    valor: plaus(num((p.valores.find((v) => /R\$/.test(v)) || '').replace(/R\$\s*/, ''))),
    direta: /venda direta/i.test(p.rotulo),
  })).filter((p) => p.valor || p.data);
  const vigente = pracas.find((p) => !p.data || Date.parse(p.data) >= agora) || pracas.at(-1) || {};
  const proxima = pracas[pracas.indexOf(vigente) + 1];
  const avaliacaoRotulo = plaus(num((val(/^Avalia/i)[0] || '').replace(/R\$\s*/, '')));
  // Sem "Avaliação": na judicial em duas praças, o lance da 1ª é a avaliação (CPC 886, 1ª praça pelo valor de avaliação).
  const avaliacao = avaliacaoRotulo || (pracas.length > 1 && !pracas[0].direta ? pracas[0].valor : 0);

  const categoria = val(/^Categoria/i)[0] || '';
  const status = limpar((h.match(/data-bind-situacaoNome[^>]*>([^<]*)/) || [])[1]);
  const tipoLeilao = limpar((h.match(/an-inflabel">\s*Tipo de Leil[^<]*<\/span>\s*<span class="an-inffill">([^<]*)/i) || [])[1]);

  // " - (02)" no fim = marca da 2ª praça que o portal cola no nome do lote; não é parte do bem.
  const titulo = limpar((h.match(/<h1>\s*(?:<span>\s*LOTE[^<]*<\/span>)?([\s\S]*?)(?:<span class="detalhe-titulo-local|<\/h1>)/i) || [])[1])
    .replace(/\s*-\s*\(\d{1,2}\)\s*$/, '');
  const endereco = limpar((h.match(/class="an-end">\s*<span>[^<]*<\/span>([\s\S]*?)<\/span>/i) || [])[1]) || null;
  const cty = h.match(/class="an-cty">\s*<span>\s*Cidade:\s*<\/span>([^<]*)<span[^>]*>\s*Estado:\s*<\/span>\s*([A-Z]{2})?/i) || [];
  const cep = ((h.match(/class="cep"[^>]*>\s*(\d{5})-?(\d{3})/) || []).slice(1).join('')) || null;
  const processo = limpar((h.match(/class="an-pro">[\s\S]*?<\/i>\s*([\d.\-/ ]{10,30})\s*</i) || [])[1]) || null;
  const obsIni = h.indexOf('class="an-obs"');
  const obs = obsIni >= 0 ? limpar(h.slice(h.indexOf('>', obsIni) + 1, h.indexOf('</div>', obsIni))) : '';

  // Cidade: o campo do portal (CAIXA ALTA, conferido no IBGE e com acento pelo texto); sem ele, o texto do bem.
  const uf = (cty[2] || '').toUpperCase() || null;
  const cidCampo = limpar(cty[1]);
  const doTexto = cidadeDoTexto(obs, uf);
  const cidade = existe(uf, cidCampo) ? cidadeComAcento(cidCampo.toUpperCase(), obs) : doTexto.cidade;
  const estado = uf || doTexto.estado || null;

  const anexos = [];
  for (const m of h.matchAll(/<a href="(https?:\/\/[^"]+)" class="an-document"[^>]*>([^<]*)<\/a>/gi)) {
    const nome = limpar(m[2]) || 'Documento';
    anexos.push({ tipo: TIPO_ANEXO.find(([re]) => re.test(nome))?.[1] || 'documento', nome, url: m[1] });
  }
  const fotos = [...new Set([...h.matchAll(/carousel-item[^>]*>\s*<img src="(https?:\/\/[^"]+)"/gi)].map((m) => m[1]))]
    .filter((u) => !/\/siteCSS\//i.test(u));
  if (!fotos.length) { const og = (h.match(/<meta name="og:image" content="(https?:\/\/[^"]+)"/) || [])[1]; if (og && !/\/siteCSS\//i.test(og)) fotos.push(og); }

  // O tipo do imóvel pelo título e pelo começo do texto do bem; a categoria do portal só decide se é imóvel.
  const inicio = `${titulo}. ${obs.slice(0, 400)}`;
  const tipoTexto = tipoDoTexto(inicio);
  const naoImovel = !CATEGORIA_IMOVEL.test(categoria) && (tipoTexto === 'Bem' || /\bplaca\b|\bchassi\b|\brenavam\b/i.test(inicio));

  const fim = Date.parse(pracas.at(-1)?.data || '');
  return {
    titulo: titulo || null, cidade, estado, endereco, cep,
    naoImovel,
    valor_avaliacao: avaliacao, valor_minimo: vigente.valor || 0,
    valor_minimo_2: proxima?.valor && proxima.valor !== vigente.valor ? proxima.valor : null,
    modalidade: vigente.direta ? 'venda_direta' : /extrajudicial/i.test(tipoLeilao) ? 'extrajudicial' : 'judicial',
    area_m2: extrairAreaM2(`${titulo} ${obs}`) || 0,
    descricao: [endereco ? `Endereço: ${endereco}` : '', obs, processo ? `Processo nº ${processo}` : ''].filter(Boolean).join('\n').slice(0, 8000) || null,
    data_leilao: vigente.data || null,
    data_leilao_2: proxima?.data || null,
    link_foto: fotos[0] || null, fotos,
    link_edital: anexos.find((a) => a.tipo === 'edital')?.url || null,
    link_matricula: anexos.find((a) => a.tipo === 'matricula')?.url || null,
    anexos,
    numero_matricula: matriculaDe(obs),
    // "Aberto para lances", "Dê sua oferta", "Aguarde o início" seguem; vendido/encerrado/cancelado/suspenso/retirado saem.
    encerrado: /vendid|encerrad|cancelad|suspens|retirad|arrematad|prejudicad|desert/i.test(status)
      || (Number.isFinite(fim) && fim < agora),
    suspenso: /suspens/i.test(status), // #687: campo de status do site
    retirado: /retirad/i.test(status),
  };
}

export const montarRow = (url, det, tenant) => {
  const row = montarRowDom(url, det, tenant, idDaUrl(url), inferirTipo);
  if (det.fotos?.length > 1) row.fotos = det.fotos;
  if (det.endereco) row.endereco = det.endereco;
  if (det.cep) row.cep = det.cep;
  if (det.valor_minimo_2) row.valor_minimo_2 = det.valor_minimo_2;
  return row;
};
export { checarQualidade };
