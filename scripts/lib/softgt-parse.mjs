/**
 * Parser puro — plataforma SoftGT ("SoftGT Informatica", meta author) — FLEX LEILÕES e LUIZ CARVALHO
 * LEILÕES (22/10, triagem #292). Site PHP com HTML pronto do servidor (sem Cloudflare; grátis).
 *
 * ESTRUTURA (medida pelo banco em 22/10, não suposta):
 *   • catálogo: Flex `/imoveis/` (cards com cidade/UF, tipo|área, praça, lance) · Luiz `/` (home lista os
 *     leilões). Os dois linkam o LEILÃO: Flex `lotes/<leilão>`, Luiz `leiloes/<leilão>`.
 *   • leilão: lista os lotes por `tela_lance(<leilão>, <ordem>)` (Flex) ou `detalhe-lote/<leilão>/<ordem>` (Luiz),
 *     e traz o EDITAL em PDF (`arquivos/<…>.pdf`, âncora "Edital").
 *   • lote: `/detalhe-lote/<leilão>/<ordem>/` — título no <h2>, fotos em `arquivos/*.jpg`, e o texto:
 *       Flex: "Data do Leilão: 22/10/2026", "Lance Inicial: R$ 21.000,00", "Avaliação R$ 42..000,00" (sic),
 *             "objeto da matrícula n.36.761", 1º/2º Hasta com datas e "Lance Mínimo".
 *       Luiz: "Lance Inicial: R$ - 3.657.541,28", "AVALIAÇÃO : R$ 7.315.082,55", "MATRÍCULA : 111620",
 *             "ENDEREÇO DO BEM: … - Aparecida De Goiânia/GO", "DESCRIÇÃO DO BEM: …".
 */
import { inferirTipo, extrairArea, proximaData, checarQualidade } from './leilaopro-parse.mjs';
import { num, plaus, textoDe, titleCase, montarRowDom, cidadeUFBare, RE_IMG_DESCARTA, UF_POR_NOME } from './dom-parse-util.mjs';
import { decodificarEntidades } from '../../api/_texto-imovel.js';
import MUNICIPIOS from '../../api/_municipios.js';
import { normCidade } from './inferir-uf.mjs';

export const TENANTS = {
  flex: { fonte: 'FLEXLEILOES', leiloeiro: 'Flex Leilões', base: 'https://www.flexleiloes.com.br', catalogo: '/imoveis/' },
  luiz: { fonte: 'LUIZCARVALHO', leiloeiro: 'Luiz Carvalho Leilões', base: 'https://www.luizleiloes.com.br', catalogo: '/' },
  // 26/10 (3ª leva das Juntas, triagem `junta_2410`): home → leilões → detalhe-lote lidos pelo banco e passados no motor
  // em seco. Os de home sem leilão (araujo, dalcanale, lelialenz) entraram em 26/10 — bloco abaixo.
  vz: { fonte: 'VZLEILOES', leiloeiro: 'VZ Leilões', base: 'https://vzleiloes.com.br', catalogo: '/' }, // 5 leilões, GO/DF/MG
  // 26/10 — LIGADOS COM CATÁLOGO VAZIO (regra do dono: ATIVO em família que já lemos fica ligado mesmo sem lote hoje).
  // Pelo banco: home 200 com meta author SoftGT, menu "TODOS OS LEILÕES / JUDICIAIS / EXTRAJUDICIAIS" e nenhum link
  // lotes/<L> ou leiloes/<L>. Fonte que nunca teve lote não entra em fonte_baseline_aprendida: sem alarme.
  araujo: { fonte: 'ARAUJOLEILMT', leiloeiro: 'Araújo Leilões (Wellington Martins Araújo)', base: 'https://araujoleiloes.com.br', catalogo: '/' }, // 0 (MT)
  dalcanale: { fonte: 'DALCANALE', leiloeiro: 'Dalcanale Leilões (Lucas Eduardo Dalcanale)', base: 'https://dalcanaleleiloes.com.br', catalogo: '/' }, // 0 (PR)
  lelialenz: { fonte: 'LELIALENZ', leiloeiro: 'Lelia Lenz Leiloeira', base: 'https://lelialenz.com.br', catalogo: '/' }, // 0 (PR)
  // 27/10 — RMM entra: o defeito que a segurava (cidade só no corpo, "situado na cidade de Mariluz-PR") foi corrigido no
  // parser (`cidadeDaDescricao` + descrição da seção "DETALHE DO LOTE"; testar:softgt-cidade). Home sem leilão hoje
  // (conferido pelo banco em 27/10) — ligada vazia, regra do dono.
  rmm: { fonte: 'RMMLEILOES', leiloeiro: 'RMM Leilões', base: 'https://rmmleiloes.com.br', catalogo: '/' }, // 0 (PR)
  // 24/12: PB Castro entra — a data, que só existe no cartão da home, agora chega ao lote (`datasDoCartao`), e carro/moto
  // vão para a coleta de veículos (o motor de imóveis já os recusa pela descrição).
  pbcastro: { fonte: 'PBCASTRO', leiloeiro: 'PB Castro Leilões (Plínio Barroso de Castro Filho)', base: 'https://www.pbcastro.com.br', catalogo: '/' },
};

/** Catálogo → leilões (nível 2 do motor). */
// 30/11 (#531): Araújo MT, Dalcanale e Lélia Lenz linkam o leilão como `detalhe-edital/<L>` (sem aspas no href) —
// os três "nunca tiveram lote" desde 26/10 com 7 / 8 / 4 leilões abertos na home (Araújo: "IMÓVEIS (11)"). A página
// do edital lista os lotes em `detalhe-lote/<L>/<O>`, que extrairUrlsDeLote já lê.
export function extrairUrlsDeEvento(html, base) {
  guardarDatasDosCartoes(html, base);
  const out = new Map();
  for (const m of String(html || '').matchAll(/href=["']?\/?((?:lotes|leiloes|detalhe-edital)\/(\d+))\/?(?=["'\s>])/gi)) {
    try { out.set(m[2], new URL(`/${m[1]}`, base).href); } catch { /* url inválida: ignora */ }
  }
  return out;
}

// DATA SÓ NO CARTÃO (24/12, PB Castro): "1ª HASTA: 02/02/2027 - 11:00 2ª HASTA: 18/02/2027" ou "VENDA DIRETA ATÉ 20/01/2027"
// está no cartão da home e em nenhuma página de dentro. Guarda por site + leilão; `parseDetalhe` usa quando a página do
// lote não tem "Data do Leilão". Cartão com duas rodadas de hastas: vale a primeira que ainda não terminou.
const cartoes = new Map();
export function datasDoCartao(texto, hoje = new Date().toISOString().slice(0, 10)) {
  const t = String(texto || '');
  const hastas = [...t.matchAll(/([12])\s*[ªº°]\s*(?:hasta|leil[ãa]o|pra[çc]a)\s*:?\s*(\d{2}\/\d{2}\/\d{4})/gi)].map((m) => [m[1], dataBr(m[2])]);
  const rodadas = [];
  for (const [n, d] of hastas) { if (n === '1' || !rodadas.length) rodadas.push([d, null]); else rodadas[rodadas.length - 1][1] = d; }
  const r = rodadas.find(([a, b]) => (b || a) >= hoje) || rodadas[rodadas.length - 1];
  if (r) return { data_leilao: r[0], data_leilao_2: r[1] };
  const ate = dataBr((t.match(/\bat[ée]\s+(?:o\s+dia\s+)?(\d{2}\/\d{2}\/\d{4})/i) || [])[1]);
  return ate ? { data_leilao: ate, data_leilao_2: null } : null;
}
function guardarDatasDosCartoes(html, base) {
  for (const c of String(html || '').split(/<ul[^>]*class=["']chamada-leilao["'][^>]*>/i).slice(1)) {
    const id = (c.match(/href=["']?\/?(?:lotes|leiloes)\/(\d+)/i) || [])[1];
    const d = id && datasDoCartao(limpo(c.split(/<\/ul>/i)[0]));
    if (d) cartoes.set(`${new URL(base).host}|${id}`, d);
  }
}

/** Leilão → lotes (`tela_lance(L, O)` ou link direto `detalhe-lote/L/O`). */
export function extrairUrlsDeLote(html, base) {
  const out = new Map();
  const h = String(html || '');
  for (const m of [...h.matchAll(/tela_lance\(\s*(\d+)\s*,\s*(\d+)\s*\)/g), ...h.matchAll(/detalhe-lote\/(\d+)\/(\d+)/g)]) {
    out.set(`${m[1]}_${m[2]}`, new URL(`/detalhe-lote/${m[1]}/${m[2]}/`, base).href);
  }
  return out;
}
export const idDaUrl = (url) => { const m = String(url).match(/detalhe-lote\/(\d+)\/(\d+)/); return m ? `${m[1]}_${m[2]}` : null; };

const limpo = (s) => decodificarEntidades(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
// "R$ - 3.657.541,28" (Luiz) e "R$ 42..000,00" (Flex, digitação do leiloeiro): o `num` tira os pontos.
const valor = (txt, rot) => plaus(num((txt.match(new RegExp(rot.source + String.raw`[^R\d]{0,40}R\$\s*-?\s*([\d.]+,\d{2})`, 'i')) || [])[1]));
const dataBr = (s) => { const m = String(s || '').match(/(\d{2})\/(\d{2})\/\s*(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : null; };

function cidadeUf(...textos) {
  for (const t of textos) {
    const ms = [...String(t || '').matchAll(/([A-Za-zÀ-ÿ'][A-Za-zÀ-ÿ' .]{1,40}?)\s*\/\s*([A-Z]{2})\b/g)];
    const m = ms[ms.length - 1];
    if (m) return { cidade: titleCase(m[1].replace(/^.*\s-\s/, '').replace(/^.*\b(?:comarca|munic[íi]pio)\s+de\s+/i, '').replace(/^.*\s(?:em|no|na|,)\s+/i, '').replace(/^.*,\s*/, '').trim()), estado: m[2] };
  }
  return { cidade: null, estado: null };
}

// Cidade/UF no TEXTO da descrição, só se existir no IBGE para a UF (27/10). Template da PB Castro e da RMM (PR): o título
// não diz a cidade e não há "ENDEREÇO DO BEM" — ela mora no corpo: "situado na cidade de Mariluz-PR" (RMM, 26/10),
// "… matrícula 10.769 do 7º CRI de Curitiba/Pr" (PB Castro 3470/1). Cada "<palavras>[-/]<UF>" do texto, com o maior
// sufixo de até 4 palavras que o IBGE conhece; a UF pode vir minúscula ("Pr"). Sem casar o IBGE, não chuta.
// 24/12: a UF também vem por extenso ("4º CRI de Curitiba/Paraná"). E "nesta Capital" num processo da Justiça do Trabalho do
// Paraná (CNJ …5.09.…) é Curitiba — é assim que o oficial descreve o endereço no auto de penhora.
function cidadeDaDescricao(desc) {
  for (const m of String(desc || '').matchAll(/((?:[A-Za-zÀ-ÿ'.]+\s+){0,3}[A-Za-zÀ-ÿ'.]+)\s*[-/]\s*([A-Za-zÀ-ÿ]+)(?![A-Za-zÀ-ÿ])/g)) {
    const uf = m[2].length === 2 ? m[2].toUpperCase() : UF_POR_NOME[m[2].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()];
    if (!uf) continue;
    const pal = m[1].trim().split(/\s+/);
    for (let i = 0; i < pal.length; i++) {
      const nome = pal.slice(i).join(' ');
      if (Object.prototype.hasOwnProperty.call(MUNICIPIOS, `${uf}|${normCidade(nome)}`)) return { cidade: titleCase(nome), estado: uf };
    }
  }
  if (/\bnesta\s+capital\b/i.test(desc || '') && /\d{7}-\d{2}\.\d{4}\.5\.09\.\d{4}/.test(desc)) return { cidade: 'Curitiba', estado: 'PR' };
  return { cidade: null, estado: null };
}

export function parseDetalhe(html, url) {
  const h = String(html || '');
  // Os caminhos do site (`arquivos/…`) são relativos à RAIZ (`<base href>` na Luiz) — contra a URL do lote
  // virariam /detalhe-lote/2982/1/arquivos/… (404).
  const raiz = `${new URL(url).origin}/`;
  const txt = decodificarEntidades(textoDe(h));
  // Flex: o título do lote é o <h2 class="texto-titulo3">; antes dele vem o menu ("Leilões Finalizados") e depois
  // um carrossel com os <h2> de OUTROS lotes (medido no 2940/1). Luiz: o <h2> perto de "LOTE 001".
  const proprio = limpo((h.match(/<h2[^>]*class=["'][^"']*texto-titulo3[^"']*["'][^>]*>([\s\S]*?)<\/h2>/i) || [])[1]);
  const titulos = [...h.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)].map((m) => limpo(m[1]))
    .filter((t) => t && !/^LOTE\s+\d/i.test(t) && !/^(?:Leil[õo]es\b|Acesso R[áa]pido|Localiza[çc][ãa]o|Informativo|Contato)/i.test(t));
  const titulo = (proprio || titulos[0] || '').replace(/^[\s\-–]+/, '').replace(/\s*CEP\s*:?\s*[\d.\-]+\s*$/i, '').slice(0, 180) || null;
  const endereco = (txt.match(/ENDERE[ÇC]O DO BEM\s*:\s*(.{5,200}?)(?:CEP|DESCRI[ÇC][ÃA]O|$)/i) || [])[1] || '';
  let { cidade, estado } = cidadeUf(titulo, endereco).cidade ? cidadeUf(titulo, endereco) : cidadeUFBare(`${titulo || ''} ${endereco}`);

  const avaliacao = valor(txt, /Avalia[çc][ãa]o\s*:?/);
  const minimo = valor(txt, /Lance\s+Inicial\s*:?/) || valor(txt, /Lance\s+M[íi]nimo[^:R]{0,60}:?/) || valor(txt, /Valor\s+M[íi]nimo\s+de\s+Venda\s*:?/);
  // 2ª praça: o "Lance Mínimo" depois de "2° Hasta"/"2º Leilão".
  const seg = txt.match(/2\s*[°º]\s*(?:Hasta|Leil[ãa]o|Pra[çc]a)[\s\S]{0,300}?Encerramento\s+em\s*:?\s*(\d{2}\/\d{2}\/\s*\d{4})/i);
  const propria = dataBr((txt.match(/Data do Leil[ãa]o\s*:\s*(\d{2}\/\d{2}\/\d{4})/i) || [])[1]);
  const cartao = propria ? null : cartoes.get(`${new URL(url).host}|${(String(idDaUrl(url) || '')).split('_')[0]}`);
  const data = propria || cartao?.data_leilao || proximaData(txt.slice(0, 6000));
  // PB Castro/RMM: sem "DESCRIÇÃO DO BEM:" — o texto vem na seção "DETALHE DO LOTE" (até o rodapé).
  const descricao = ((txt.match(/DESCRI[ÇC][ÃA]O DO BEM\s*:\s*([\s\S]{20,2500}?)(?:Valor M[íi]nimo de Venda|Em caso de diverg|LOTE \d{3}\b|$)/i) || [])[1] || '').trim()
    || ((txt.match(/DETALHE DO LOTE\s+([\s\S]{20,2500}?)(?:Edif[íi]cio PB Castro|Acesso R[áa]pido|Copyright|$)/i) || [])[1] || '').trim() || null;
  if (!cidade && descricao) ({ cidade, estado } = cidadeDaDescricao(descricao));
  const mat = (txt.match(/matr[íi]cula\s*(?:n[º°.]?\s*)?:?\s*([\d.]{3,})/i) || [])[1]?.replace(/\.$/, '') || null;
  const status = limpo((h.match(/id=["']status["'][^>]*>([\s\S]{0,120}?)<\/span>/i) || [])[1] || '');

  // Documentos: PDF/DOC em `arquivos/`; a âncora "Edital" diz o que é (o nome do arquivo é número).
  const anexos = [];
  for (const m of h.matchAll(/<a\b[^>]*href=["']([^"']+\.(?:pdf|docx?))["'][^>]*>([\s\S]{0,80}?)<\/a>/gi)) {
    let u; try { u = new URL(m[1], raiz).href; } catch { continue; }
    if (anexos.some((a) => a.url === u)) continue;
    const rot = limpo(m[2]);
    const tipo = /edital/i.test(rot) ? 'edital' : /matr[íi]cula/i.test(rot) ? 'matricula' : /laudo|avalia/i.test(rot) ? 'laudo' : 'outro';
    anexos.push({ tipo, nome: rot || 'Documento', url: u });
  }
  const fotos = [...new Set([...h.matchAll(/(?:src|href)=["']?([^"'\s>]*arquivos\/[^"'\s>]+\.(?:jpe?g|png|webp))/gi)].map((m) => m[1]))]
    .filter((s) => !RE_IMG_DESCARTA.test(s)).map((s) => { try { return new URL(s, raiz).href; } catch { return null; } }).filter(Boolean);

  return {
    titulo: titulo ? titleCase(titulo).replace(/\/([a-z]{2})\b/g, (_, uf) => `/${uf.toUpperCase()}`) : null, cidade, estado,
    valor_avaliacao: avaliacao || minimo, valor_minimo: minimo || avaliacao,
    modalidade: /extrajudicial/i.test(txt) ? 'extrajudicial' : /processo|vara|hasta|penhor/i.test(txt) ? 'judicial' : 'extrajudicial',
    area_m2: extrairArea(titulo || '', `${descricao || ''} ${txt.slice(0, 1500)}`),
    descricao, data_leilao: data, data_leilao_2: (seg && dataBr(seg[1])) || cartao?.data_leilao_2 || null,
    numero_matricula: mat, anexos,
    link_edital: anexos.find((a) => a.tipo === 'edital')?.url || null,
    link_matricula: anexos.find((a) => a.tipo === 'matricula')?.url || null,
    link_foto: fotos[0] || null,
    encerrado: /arrematad|vendid|encerrad|cancelad|suspens|retirad/i.test(status),
  };
}

export const montarRow = (url, det, tenant) => montarRowDom(url, det, tenant, idDaUrl(url), inferirTipo);
export { checarQualidade };
