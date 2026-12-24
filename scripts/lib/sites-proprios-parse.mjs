/**
 * SITES PRÓPRIOS DE LEILOEIRO (24/12, dono: "seguir com os demais sites de leiloeiros"). Cinco sites que nenhuma plataforma
 * já lida cobre, todos abertos por fetch direto (grátis) e pequenos demais para um arquivo cada:
 *   · GRUPOCARVALHO (SP, Next.js): o evento traz TODOS os lotes no JSON da página — nenhum lote é aberto um a um;
 *   · LEILOESFREIRE (AL/PE, Laravel): o <select> do evento lista todos os lotes; a página do lote traz o JSON dele;
 *   · CELSOCUNHA (CE): eventos do órgão de trânsito são quase todos sucata — `?situacao=1` é o filtro "Circulação" do site;
 *   · ROSSILEILOES (SP): dezenas de leilões de máquina com veículos no meio; quem decide é o título do cartão;
 *   · MAYCOSANTOS (RR): /api/lotes.json, feed público que o próprio site anuncia.
 * Puro, sem rede. Teste: `npm run testar:sites-proprios`.
 */
import { inferirTipo, checarQualidade, extrairArea } from './leilaopro-parse.mjs';
import { montarRowDom, num, plaus, titleCase, textoDe, UFS } from './dom-parse-util.mjs';
import { decodificarEntidades, numeroMatriculaDoTexto } from '../../api/_texto-imovel.js';
import { limparNome } from './veiculos-menores.mjs';
import { ehVeiculoInteiro } from './veiculo-do-lote.mjs';
import { tipoVeiculo } from './nordeste-veiculo.mjs';

export { checarQualidade };

export const TENANTS = {
  carvalho: { fonte: 'GRUPOCARVALHO', leiloeiro: 'Grupo Carvalho Leilões', base: 'https://www.grupocarvalholeiloes.com.br', catalogo: '/' },
  freire: { fonte: 'LEILOESFREIRE', leiloeiro: 'Leilões Freire', base: 'https://www.leiloesfreire.com.br', catalogo: '/leiloes' },
  celso: { fonte: 'CELSOCUNHA', leiloeiro: 'Celso Cunha Leilões (Celso Alves Cunha)', base: 'https://www.celsocunhaleiloes.com.br', catalogo: '/agenda-de-leiloes' },
  rossi: { fonte: 'ROSSILEILOES', leiloeiro: 'Rossi Leilões', base: 'https://www.rossileiloes.com.br', catalogo: '/' },
  mayco: { fonte: 'MAYCOSANTOS', leiloeiro: 'Mayco Silva dos Santos (JUCERR 006/17)', base: 'https://maycosantos.lel.br', catalogo: '/api/lotes.json' },
};
export const TENANTS_VEICULOS = [TENANTS.carvalho, TENANTS.freire, TENANTS.celso, TENANTS.rossi].map((t) => ({ ...t, catalogoVeiculos: t.catalogo }));
export const TENANTS_IMOVEIS = [{ ...TENANTS.rossi, catalogo: '/leilao/LeilaoPorCategoria/2/leilao-imoveis' }, TENANTS.mayco];

const siteDe = (url) => Object.keys(TENANTS).find((k) => String(url || '').startsWith(TENANTS[k].base)) || null;
const passou = (iso, agora) => !!iso && new Date(iso) < agora;
const reais = (s) => plausVeiculo(num(s));
// Moto e carro de pátio saem por menos de R$ 1.000 (o piso do `plaus` é de imóvel).
const plausVeiculo = (v) => (v >= 50 && v <= 500_000_000 ? v : 0);
const jsonDoAtributo = (html, nome) => {
  const m = String(html || '').match(new RegExp(`:${nome}="([^"]*)"`));
  if (!m) return null;
  try { return JSON.parse(decodificarEntidades(m[1])); } catch { return null; } // padrao-ok: JSON truncado = lote sem leitura (contado como "sem detalhe")
};

// ── Grupo Carvalho ──
export function rscDe(html) {
  let s = '';
  for (const m of String(html || '').matchAll(/self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g)) {
    try { s += JSON.parse(`"${m[1]}"`); } catch { /* pedaço malformado: o JSON do leilão não fecha e leilaoCarvalho devolve null */ }
  }
  return s;
}
/** Lê o objeto JSON que começa em `ini`, respeitando texto entre aspas. */
function objetoEm(s, ini) {
  let nivel = 0, aspas = false;
  for (let i = ini; i < s.length; i++) {
    const c = s[i];
    if (aspas) { if (c === '\\') i++; else if (c === '"') aspas = false; continue; }
    if (c === '"') aspas = true;
    else if (c === '{') nivel++;
    else if (c === '}' && --nivel === 0) { try { return JSON.parse(s.slice(ini, i + 1)); } catch { return null; } } // padrao-ok: null = evento não lido
  }
  return null;
}
export function leilaoCarvalho(html) {
  const s = rscDe(html), i = s.indexOf('"leilao":{');
  return i < 0 ? null : objetoEm(s, i + 9);
}
function detalhesCarvalho(html, base, agora) {
  const out = new Map(), l = leilaoCarvalho(html);
  // Sucata (para desmonte ou prensa) só empresa credenciada arremata: o evento inteiro fica fora.
  const classe = `${l?.name || ''} ${(l?.Classificacoes || []).map((c) => c.descricao).join(' ')}`;
  if (!l || /sucata|prensa|desmonte/i.test(classe)) return out;
  const comitente = String(l.LeilaoLogo?.description || '').trim();
  for (const x of l.Lotes || []) {
    const bruto = String(x.titulo || '').trim();
    const anos = bruto.match(/((?:19|20)\d{2})\s*\/\s*((?:19|20)\d{2})/);
    const nome = bruto.replace(/\s*-?\s*(?:19|20)\d{2}\s*\/\s*(?:19|20)\d{2}.*$/, '').replace(/-[A-Za-zÀ-ÿ ]+$/, '').replace(/\s*\/\s*/g, '/').trim();
    const uf = (String(x.endereco || '').match(/[–-]\s*([A-Z]{2})[\s.]*$/) || [])[1];
    const slug = bruto.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9.]+/g, '-').replace(/^-|-$/g, '');
    out.set(`${base}/lote/${slug}/${x.id}`, {
      titulo: `${nome}${anos ? ` ${anos[1]}/${anos[2]}` : ''}`,
      descricao: [String(x.descricao || '').replace(/\s+/g, ' ').trim(), x.observacao && `Conservação: ${x.observacao}`, /direito a documento/i.test(classe) && 'Com direito a documento',
        x.endereco && `Endereço do pátio onde o veículo está armazenado: ${x.endereco}`, comitente && `Comitente: ${comitente}`].filter(Boolean).join('. '),
      valor_minimo: plausVeiculo(Number(x.lanceMinimo) || 0), modalidade: 'extrajudicial',
      cidade: titleCase(String(x.cidade || l.cidade || '').replace(/^bols[ãa]o\s+/i, '')) || null, estado: UFS.has(uf) ? uf : null,
      data_leilao: l.dataHoraEncerramento || null, link_edital: l.edital || null, fotos: x.fotos || [], link_foto: x.fotos?.[0] || null,
      encerrado: l.status === 'encerrado' || passou(l.dataHoraEncerramento, agora),
    });
  }
  return out;
}

// ── Mayco Santos ──
function detalhesMayco(json, agora) {
  const out = new Map();
  let d; try { d = JSON.parse(json); } catch { return out; } // padrao-ok: feed ilegível = 0 lote, e a saúde da fonte acusa
  for (const x of d.lotes || []) {
    if (!/im[óo]ve/i.test(x.categoria || '')) continue;
    const texto = String(x.descricao || '');
    out.set(x.url, {
      titulo: x.titulo, descricao: texto, cidade: x.cidade || null, estado: UFS.has(x.estado) ? x.estado : null,
      valor_avaliacao: plaus(num((texto.match(/avalia[çc][ãa]o[^:]*:\s*R\$\s*([\d.,]+)/i) || [])[1])), valor_minimo: plaus(Number(x.lance_minimo) || 0),
      area_m2: extrairArea(`${x.titulo} ${texto}`) || 0, numero_matricula: numeroMatriculaDoTexto(texto) || null,
      modalidade: /judicial/i.test(x.leilao || '') ? 'judicial' : 'extrajudicial', data_leilao: String(x.encerramento || x.abertura || '').slice(0, 10) || null,
      link_edital: x.edital || null, link_foto: x.foto || null, encerrado: x.situacao !== 'aberto' || passou(x.encerramento, agora),
    });
  }
  return out;
}

// ── contrato do motor ──
export function extrairUrlsDeEvento(html, base) {
  const out = new Map(), h = String(html || ''), site = siteDe(base);
  if (site === 'carvalho') {
    const s = rscDe(h);
    // A home traz os 70+ leilões já feitos; só o que não está "encerrado" é aberto.
    const encerrados = new Set(); let ini = 0;
    for (const m of s.matchAll(/"slug":"([^"]+)"/g)) { if (/"status":"encerrado"/.test(s.slice(ini, m.index))) encerrados.add(m[1]); ini = m.index; }
    for (const m of h.matchAll(/href="(\/leilao\/([^"/]+)\/(\d+))"/g)) if (!encerrados.has(m[2])) out.set(m[3], base + m[1]);
  } else if (site === 'freire') {
    for (const c of h.split('class="leilao_titulo"').slice(1)) {
      const id = (c.match(/\/leilao\/(\d+)/) || [])[1];
      if (id && /Aberto para Lances/i.test(c.split('home_info_leilao_titulo')[0])) out.set(id, `${base}/leilao/${id}`);
    }
  } else if (site === 'celso') {
    for (const m of h.matchAll(/href="(?:https:\/\/www\.celsocunhaleiloes\.com\.br)?(\/leilao\/(\d+)\/[^"?]+)"/g)) {
      out.set(m[2], base + m[1]); out.set(`${m[2]}c`, `${base}${m[1]}?situacao=1`);
    }
  } else if (site === 'rossi') {
    for (const m of h.matchAll(/leilao\/detalhe\/(\d+)(?=[/"?])/g)) out.set(m[1], `${base}/leilao/detalhe/${m[1]}`);
  }
  return out;
}

export function extrairUrlsDeLote(html, base, agora = new Date()) {
  const out = new Map(), h = String(html || ''), site = siteDe(base);
  if (site === 'carvalho') for (const u of detalhesCarvalho(h, base, agora).keys()) out.set(idDaUrl(u), u);
  if (site === 'mayco') for (const u of detalhesMayco(h, agora).keys()) out.set(idDaUrl(u), u);
  if (site === 'freire') for (const m of h.matchAll(/<option[^>]*value="(\d+)"[^>]*>\s*LOTE\s+\w+/gi)) out.set(m[1], `${base}/leilao/lote/${m[1]}`);
  if (site === 'celso') for (const c of h.split('<div class="item">').slice(1)) {
    const m = c.match(/href="(\/lote\/(\d+)\/[^"]+)"/);
    if (m && !/<p>\s*SUCATA|\|\s*SUCATA/i.test(c)) out.set(m[2], base + m[1]);
  }
  // O endereço do lote não diz o que ele é: o título do cartão vai depois do "#", só para `candidataVeiculo` decidir se abre.
  if (site === 'rossi') for (const m of h.matchAll(/<a class="text-center font-16" href="[^"]*\/lote\/detalhe\/(\d+)[^"]*">([\s\S]*?)<\/a>/g)) {
    out.set(m[1], `${base}/lote/detalhe/${m[1]}#${encodeURIComponent(textoDe(m[2]).trim())}`);
  }
  return out;
}
export const detalhesDoCatalogo = (html, base, agora = new Date()) => {
  const site = siteDe(base);
  return site === 'carvalho' ? detalhesCarvalho(html, base, agora) : site === 'mayco' ? detalhesMayco(html, agora) : new Map();
};
export function candidataVeiculo(url) {
  const t = decodeURIComponent(String(url).split('#')[1] || '');
  return !t || veiculoNoTituloSolto(semVideo(t));
}
// A Rossi vende de tudo (medido em 24/12: 200 títulos, 20 passavam no filtro comum e só 2 eram veículo — "MOTOR 10 HP", "EIXO ZF",
// "relógios mecânicos"). Aqui o título tem que COMEÇAR pelo tipo ou pela marca e trazer o ano; sem isso, fica de fora.
const RE_COMECA_VEICULO = /^(?:\d+\s*(?:un\.?)?\s*[-–]?\s*)?(?:ve[íi]culo|autom[óo]vel|carro|motocicleta|motoneta|moto\b|caminh[ãa]o|caminhonete|camionete|camioneta|cavalo mec|[ôo]nibus|micro-?[ôo]nibus|van\b|furg[ãa]o|semi-?\s?reboque|reboque|carreta|(?:imp\.?\s*|i\s*\/\s*)?(?:vw|volkswagen|fiat|ford|gm|chevrolet|honda|yamaha|suzuki|kawasaki|toyota|hyundai|renault|nissan|jeep|peugeot|citro[eë]n|mitsubishi|mmc|kia|bmw|mercedes|m\.?\s?benz|audi|scania|iveco|volvo|land rover|porsche|dodge|chery|byd)\b)/i;
const RE_PARTE_OU_MAQUINA = /\b(motor(?:es)?\s+(?!\d[.,]\d)\w*\s*(?:parcial|completo|diesel|estacion)|c[âa]mbio|eixo|cabine|ca[çc]amba|carroceria|pneus?\s+(?:usad|nov)|rodas?\s+(?:avuls|usad)|pe[çc]as|empilhadeira|retroescavadeira|p[áa] carregadeira|escavadeira|gerador|sucata)\b/i;
export function veiculoNoTituloSolto(t) {
  return RE_COMECA_VEICULO.test(t) && !(RE_PARTE_OU_MAQUINA.test(t) && !/^(?:caminh|cavalo|semi|reboque|carreta)/i.test(t)) && !/\bsucata\b|painel de mensagem/i.test(t) && /\b(?:19[5-9]\d|20[0-3]\d)\b/.test(t) && ehVeiculoInteiro(t);
}
export function idDaUrl(url) {
  const u = String(url || '').split('#')[0];
  return (u.match(/[?&]id=(\d+)/) || u.match(/\/lote\/(?:detalhe\/)?(\d+)/) || u.match(/\/(\d+)\/?$/) || [])[1] || null;
}
const semVideo = (t) => String(t || '').replace(/\[\s*v[íi]deos?\s*\]/gi, ' ').replace(/\s+/g, ' ').trim();

function detalheFreire(html, url, agora) {
  const x = jsonDoAtributo(html, 'data-lote'), l = jsonDoAtributo(html, 'data-leilao');
  if (!x || !l) return null;
  let midia = [], editais = [];
  try { midia = JSON.parse(x.midia || '[]'); } catch { /* sem foto legível */ }
  try { editais = JSON.parse(l.arquivo_edital || '[]'); } catch { /* sem edital legível */ }
  const arq = (p) => `${TENANTS.freire.base}/storage/${String(p).replace(/\\/g, '/')}`;
  const orgao = (String(l.titulo || '').match(/^\s*(prefeitura\s+(?:municipal|m\.)?\s*de\s+(.+?))\s*-\s*([A-Z]{2})\b/i) || []);
  const nome = textoDe(x.nome).trim();
  const fotos = midia.map(arq);
  return {
    titulo: limparNome(nome.replace(/\bano\/mod(?:elo)?\s+(\d{2})\/(\d{2})(?!\d)/i, (_, a, b) => `ANO/MOD ${seculo(a)}/${seculo(b)}`)),
    descricao: [nome, textoDe(x.informacoes_complementares), textoDe(x.observacoes), x.local_retirada && `Local de retirada: ${textoDe(x.local_retirada)}`,
      orgao[1] ? `Comitente: órgão público (${orgao[1]}) — bem do próprio comitente` : `Leilão: ${l.titulo}`].map((s) => String(s || '').trim()).filter(Boolean).join('\n'),
    // Sem valor de avaliação: o site chama assim o lance de partida, e virar "desconto" na nossa tela seria falso.
    valor_minimo: plausVeiculo(Number(x.valor_lance) || Number(x.valor_lance_minimo) || Number(x.valor_avaliacao) || 0),
    modalidade: Number(l.tipo_leilao_id) === 2 ? 'extrajudicial' : 'judicial', cidade: orgao[2] ? titleCase(orgao[2].trim()) : null, estado: UFS.has(orgao[3]) ? orgao[3] : null,
    data_leilao: l.data || l.data_leilao || null, link_edital: editais[0]?.download_link ? arq(editais[0].download_link) : null, fotos, link_foto: fotos[0] || null,
    // situação 1 = aguardando lance, 2 = em disputa; 3 = retirado, e o resto já terminou.
    encerrado: ![1, 2].includes(Number(x.situacao)) || passou(l.data || l.data_leilao, agora),
  };
}
const seculo = (a) => (Number(a) > 50 ? `19${a}` : `20${a}`);

function detalheCelso(html) {
  const h = String(html || ''), t = textoDe(h);
  const nome = textoDe((h.match(/title-lote">([\s\S]*?)<\/div>/) || [])[1]).trim();
  if (!nome) return null;
  const campo = (r) => ((t.match(new RegExp(`${r}\\s*:\\s*([^»]*?)\\s*(?:»|Observa[çc])`, 'i')) || [])[1] || '').trim();
  const ano = campo('Ano').match(/(\d{4})\s*\/\s*(\d{4})/);
  // "SHINERAY", "I/HAOJIAN"… o site diz o tipo; o nome, nem sempre.
  const moto = /^moto/i.test(campo('Tipo de bem')) && tipoVeiculo(nome) !== 'moto' ? 'Motocicleta ' : '';
  const comitente = campo('Comitente');
  const mun = comitente.match(/munic[íi]pio de ([^/]+)\/([A-Z]{2})/i);
  const fortaleza = /autarquia municipal de tr[âa]nsito e cidadania/i.test(comitente); // AMC é o órgão de trânsito de Fortaleza
  const fotos = [...new Set([...h.matchAll(/swiper-slide"><a href="(https:[^"]*\/imgTmp\/[^"]+)"/g)].map((m) => m[1]))];
  return {
    titulo: `${moto}${nome}${ano ? ` ${ano[1]}/${ano[2]}` : ''}`,
    descricao: [nome, ...['Marca', 'Modelo', 'Ano', 'Cor', 'Combustivel', 'Tipo de bem', 'Cond\\. Funcionamento', 'Tipo de monta', 'Status', 'P[áa]tio'].map((r) => { const v = campo(r); return v && `${r.replace(/\\|\[áa\]/g, (x) => (x === '\\' ? '' : 'á'))}: ${v}`; }),
      comitente && `Comitente: ${mun ? `órgão público (${comitente}) — bem do próprio comitente` : comitente}`].filter(Boolean).join('\n'),
    valor_minimo: reais((t.match(/Lance (?:atual|inicial)\s*:\s*R\$\s*([\d.,]+)/i) || [])[1]), modalidade: 'extrajudicial',
    cidade: mun ? titleCase(mun[1].trim()) : fortaleza ? 'Fortaleza' : null, estado: mun ? mun[2].toUpperCase() : fortaleza ? 'CE' : null,
    data_leilao: null, link_edital: (h.match(/href="([^"]*\/download\/[^"]+\.pdf)"/) || [])[1] || null, fotos, link_foto: fotos[0] || null,
    encerrado: /^\(?sucata/i.test(nome),
  };
}
/** A data mora na página do LEILÃO (no <title>), não na do lote. */
export const eventoCelso = (html) => { const m = String(html || '').match(/title-leilao">[\s\S]{0,200}?href="(\/leilao\/\d+\/[^"]+)"/); return m ? TENANTS.celso.base + m[1] : null; };
export const dataEventoCelso = (html) => dataBr((String(html || '').match(/<title>[^<]*?data:\s*([^<]*)/i) || [])[1]);
export const comDataDoEvento = (det, data, agora = new Date()) => ({ ...det, data_leilao: data || null, encerrado: det.encerrado || passou(data, agora) });
const dataBr = (s) => {
  const m = String(s || '').match(/(\d{2})[./](\d{2})[./](20\d{2})(?:\s*(?:às|as|-)?\s*(\d{2})[:h](\d{2}))?/);
  return m ? `${m[3]}-${m[2]}-${m[1]}T${m[4] || '12'}:${m[5] || '00'}:00-03:00` : null;
};

function detalheRossi(html, url, agora) {
  const h = String(html || ''), t = textoDe(h);
  const nome = semVideo(textoDe((h.match(/<h4 class="no-margin-top[^"]*">([\s\S]*?)<\/h4>/) || [])[1]));
  if (!nome) return null;
  const id = idDaUrl(url);
  const titulo = nome.replace(/^leil[ãa]o\s+extrajud[^-–]*[-–]\s*lei\s*9\.?514\/97\s*[-–]?\s*/i, '').replace(/^[^A-Za-z]*fiduc[^-–]*[-–]\s*/i, '') || nome;
  const local = (t.match(/Local do lote\s+([\s\S]{0,200}?),\s*([A-Z]{2})\b/) || []);
  const cidade = local[1] ? local[1].split(/[,.]/).pop().trim() : null;
  const espec = ((t.match(/Especifica[çc][õo]es\s+([\s\S]*?)(?:[ÚU]ltimos lances|Local do lote)/) || [])[1] || '').replace(/Mais informa[çc][õo]es, favor entrar em contato:[\d\s()/-]*(?:ou[\d\s()/-]*)?/i, '').replace(/Clique aqui e veja o V[íi]deo \d+/gi, '').trim();
  const data = dataBr((t.match(/\bData:\s*([\d.]+\s*às\s*[\d:]+)/) || [])[1]);
  const fotos = [...new Set([...h.matchAll(/https:\/\/[a-z0-9]+\.cloudfront\.net\/img\/leiloes\/\d+\/lotes\/(\d+)\/[^"'<>]+?\.(?:jpe?g|png|webp)/gi)].filter((m) => m[1] === id).map((m) => encodeURI(decodeURI(m[0].replace(/\+/g, ' ')))))];
  const praca = (n) => { const m = t.match(new RegExp(`${n}º\\s*LEIL[ÃA]O\\s*:?\\s*R\\$\\s*([\\d.,]+)[^R]*?(?:\\ba\\s+)(\\d{2}\\/\\d{2}\\/\\d{4})`, 'i')); return m ? { valor: num(m[1]), data: m[2].split('/').reverse().join('-') } : null; };
  const p1 = praca(1), p2 = praca(2);
  return {
    titulo, descricao: `${nome}\n${espec}`.trim(), cidade: cidade && UFS.has(local[2]) ? cidade : null, estado: UFS.has(local[2]) ? local[2] : null,
    valor_minimo: p2?.valor || reais((t.match(/Lance inicial\s*:?\s*R\$\s*([\d.,]+)/i) || [])[1]), valor_avaliacao: p1?.valor || 0,
    data_leilao: p1?.data || data, data_leilao_2: p2?.data || null, modalidade: /processo\s*n|vara\s+c[íi]vel/i.test(t) ? 'judicial' : 'extrajudicial',
    area_m2: num((espec.match(/([\d.,]+)\s*(?:m²|metros quadrados)\s*de\s*[áa]rea\s*(?:real\s*)?privativa/i) || [])[1]) || extrairArea(espec) || 0,
    numero_matricula: numeroMatriculaDoTexto(espec) || null, link_matricula: linkRotulo(h, 'Matr[íi]cula'), link_edital: linkRotulo(h, 'Edital'),
    fotos, link_foto: fotos[0] || null, encerrado: /\b(?:vendido|arrematado|lote encerrado|retirado)\b/i.test(t.slice(0, 1200)) || passou(p2?.data || data, agora),
  };
}
function linkRotulo(h, rotulo) {
  const m = h.match(new RegExp(`<a[^>]+href="([^"#]+)"[^>]*>(?:\\s|&nbsp;|<[^>]+>)*${rotulo}\\s*<`, 'i'));
  if (!m || /^javascript/i.test(m[1])) return null;
  try { return new URL(m[1], TENANTS.rossi.base).href; } catch { return null; } // padrao-ok: href malformado = sem link
}

export function parseDetalhe(html, url, opts) {
  const agora = opts?.agora || new Date(), site = siteDe(url);
  return site === 'freire' ? detalheFreire(html, url, agora) : site === 'celso' ? detalheCelso(html) : site === 'rossi' ? detalheRossi(html, url, agora) : null;
}
/** Título de veículo: na Rossi o cartão mistura nome e ficha; nos outros já vem limpo. */
export function parseDetalheVeiculo(html, url, opts) {
  const det = parseDetalhe(html, url, opts);
  return det && siteDe(url) === 'rossi' ? { ...det, titulo: limparNome(det.titulo) || det.titulo } : det;
}
export function montarRow(url, det, tenant) {
  return montarRowDom(String(url).split('#')[0], det, tenant, idDaUrl(url), inferirTipo);
}
/** Veículo leva a galeria inteira; a tabela de imóveis não tem essa coluna. */
export const montarRowVeiculo = (url, det, tenant) => ({ ...montarRow(url, det, tenant), ...(det.fotos?.length ? { fotos: det.fotos } : {}) });
