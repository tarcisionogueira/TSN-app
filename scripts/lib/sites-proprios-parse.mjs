/**
 * SITES PRÓPRIOS DE LEILOEIRO (24/12, dono: "seguir com os demais sites de leiloeiros"). Cinco sites que nenhuma plataforma
 * já lida cobre, todos abertos por fetch direto (grátis) e pequenos demais para um arquivo cada:
 *   · GRUPOCARVALHO (SP, Next.js): o evento traz TODOS os lotes no JSON da página — nenhum lote é aberto um a um;
 *   · LEILOESFREIRE (AL/PE, Laravel): o <select> do evento lista todos os lotes; a página do lote traz o JSON dele;
 *   · CELSOCUNHA (CE): eventos do órgão de trânsito são quase todos sucata — `?situacao=1` é o filtro "Circulação" do site;
 *   · ROSSILEILOES (SP): dezenas de leilões de máquina com veículos no meio; quem decide é o título do cartão;
 *   · MAYCOSANTOS (RR): /api/lotes.json, feed público que o próprio site anuncia;
 *   · ARREMATE (Uruguaiana/RS): valor e encerramento só estão no cartão da lista (a ficha os preenche por JavaScript);
 *   · DAUX (SC): home → leilão → lote, em iso-8859-1;
 *   · VALERO (SP): saiu da Suporte em 24/12 para site próprio; lista de leilões em páginas → leilão → lote.
 *   · CAMILAGAIA (PR): home → edital → lote; a data só está no cartão do edital;
 *   · MNLEILAO (RN): lista → leilão → lote; o nome do bem só está no cartão;
 *   · FAVARETO (PR): veículos de banco e seguradora; preço e estado do bem na lista, fotos e ficha no JSON da página do lote.
 *   · LEILOEIROPUBLICO (SC/SP/RS/DF/TO, Rodolfo Schöntag): lista em JSON por categoria; os blocos repassados do Comprei (PGFN) e da
 *     Caixa ficam fora, porque já entram pela fonte de cada um.
 * Puro, sem rede. Teste: `npm run testar:sites-proprios`.
 */
import { inferirTipo, checarQualidade, extrairArea } from './leilaopro-parse.mjs';
import { montarRowDom, num, plaus, titleCase, textoDe, UFS } from './dom-parse-util.mjs';
import { decodificarEntidades, numeroMatriculaDoTexto } from '../../api/_texto-imovel.js';
import { limparNome } from './veiculos-menores.mjs';
import { ehVeiculoInteiro, slugPareceVeiculo } from './veiculo-do-lote.mjs';
import { tipoVeiculo } from './nordeste-veiculo.mjs';
import { cidadePorBarra } from './leiloar-parse.mjs';
import { montarDocumentos, docsDoHtml } from './docs-do-lote.mjs';

export { checarQualidade };

export const TENANTS = {
  carvalho: { fonte: 'GRUPOCARVALHO', leiloeiro: 'Grupo Carvalho Leilões', base: 'https://www.grupocarvalholeiloes.com.br', catalogo: '/' },
  freire: { fonte: 'LEILOESFREIRE', leiloeiro: 'Leilões Freire', base: 'https://www.leiloesfreire.com.br', catalogo: '/leiloes' },
  celso: { fonte: 'CELSOCUNHA', leiloeiro: 'Celso Cunha Leilões (Celso Alves Cunha)', base: 'https://www.celsocunhaleiloes.com.br', catalogo: '/agenda-de-leiloes' },
  rossi: { fonte: 'ROSSILEILOES', leiloeiro: 'Rossi Leilões', base: 'https://www.rossileiloes.com.br', catalogo: '/' },
  mayco: { fonte: 'MAYCOSANTOS', leiloeiro: 'Mayco Silva dos Santos (JUCERR 006/17)', base: 'https://maycosantos.lel.br', catalogo: '/api/lotes.json' },
  arremate: { fonte: 'ARREMATELEL', leiloeiro: 'Marcos Vinicius Menezes Quadros (Arremate)', base: 'https://www.arremate.lel.br', catalogo: '/leiloes-judiciais' },
  daux: { fonte: 'DAUXLEILOES', leiloeiro: 'Daux Leilões (Felipe Gonzaga Daux)', base: 'https://daux.com.br', catalogo: '/' },
  valero: { fonte: 'VALEROLEILOES', leiloeiro: 'Valero Leilões (José Valero Santos Junior)', base: 'https://www.valeroleiloes.com.br', catalogo: '/leiloes?tipo=todos', maxPages: 12 },
  camila: { fonte: 'CAMILAGAIA', leiloeiro: 'Camila Gaia Leilões', base: 'https://camilagaialeiloes.com.br', catalogo: '/' },
  mn: { fonte: 'MNLEILAO', leiloeiro: 'MN Leilão', base: 'https://mnleilao.com.br', catalogo: '/busca' },
  favareto: { fonte: 'FAVARETO', leiloeiro: 'Favareto Leilões (Luiz Odair Favareto, JUCEPAR 624)', base: 'https://www.favaretoleiloes.com.br', catalogo: '/leiloes/' },
  publico: { fonte: 'LEILOEIROPUBLICO', leiloeiro: 'Leiloeiro Público (Rodolfo da Rosa Schöntag)', base: 'https://www.leiloeiropublico.com.br', catalogo: '/ResultadoPesquisaCategoria.aspx?Categoria=Im%C3%B3veis', catalogoVeiculos: '/ResultadoPesquisaCategoria.aspx?Categoria=Ve%C3%ADculos' },
};
export const TENANTS_VEICULOS = [TENANTS.carvalho, TENANTS.freire, TENANTS.celso, TENANTS.rossi, TENANTS.arremate, TENANTS.daux, TENANTS.valero, TENANTS.mn, TENANTS.favareto, TENANTS.publico].map((t) => ({ ...t, catalogoVeiculos: t.catalogoVeiculos || t.catalogo }));
export const TENANTS_IMOVEIS = [{ ...TENANTS.rossi, catalogo: '/leilao/LeilaoPorCategoria/2/leilao-imoveis' }, TENANTS.mayco, TENANTS.arremate, TENANTS.daux, TENANTS.valero, TENANTS.camila, TENANTS.mn, TENANTS.publico];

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
export function extrairUrlsDeEvento(html, base, agora = new Date()) {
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
  } else if (site === 'daux') {
    for (const c of h.split('class="datas"').slice(1)) {
      const id = (c.match(/href="\/leilao\/(\d+)"/) || [])[1];
      if (id && !/Suspenso|Encerrado|Cancelado/i.test(c.split('</li>')[0])) out.set(id, `${base}/leilao/${id}`);
    }
  } else if (site === 'celso') {
    for (const m of h.matchAll(/href="(?:https:\/\/www\.celsocunhaleiloes\.com\.br)?(\/leilao\/(\d+)\/[^"?]+)"/g)) {
      out.set(m[2], base + m[1]); out.set(`${m[2]}c`, `${base}${m[1]}?situacao=1`);
    }
  } else if (site === 'valero') {
    for (const m of h.matchAll(/href="(?:https:\/\/www\.valeroleiloes\.com\.br)?(\/leiloes\/(\d+)(?:\/[^"?#]*)?)"/g)) if (!out.has(m[2])) out.set(m[2], base + m[1]);
  } else if (site === 'camila') {
    for (const c of h.split('class="box-status"').slice(1)) {
      const id = (c.match(/href="?detalhe-edital\/(\d+)/) || [])[1];
      if (id && /em aberto/i.test(c.slice(0, 900))) out.set(id, `${base}/detalhe-edital/${id}`);
    }
  } else if (site === 'mn') {
    // Do mais novo para o mais antigo; o cartão traz a data.
    for (const c of h.split(/href="https:\/\/mnleilao\.com\.br\/show\/(?=\d+")/).slice(1)) {
      const id = c.match(/^\d+/)[0], dia = dataBr(textoDe(c));
      if (dia && !passou(dia.replace(/T.*/, 'T23:59:00-03:00'), agora)) out.set(id, `${base}/show/${id}`);
    }
  } else if (site === 'favareto') {
    for (const m of h.matchAll(/href=["'](?:\.?\/)?edital\/(\d+)/g)) out.set(m[1], `${base}/edital/${m[1]}`);
  } else if (site === 'rossi') {
    for (const m of h.matchAll(/leilao\/detalhe\/(\d+)(?=[/"?])/g)) out.set(m[1], `${base}/leilao/detalhe/${m[1]}`);
  }
  return out;
}

export function extrairUrlsDeLote(html, base, agora = new Date()) {
  const out = new Map(), h = String(html || ''), site = siteDe(base);
  if (site === 'carvalho') for (const u of detalhesCarvalho(h, base, agora).keys()) out.set(idDaUrl(u), u);
  if (site === 'mayco') for (const u of detalhesMayco(h, agora).keys()) out.set(idDaUrl(u), u);
  if (site === 'valero') for (const m of h.matchAll(/href="(?:https:\/\/www\.valeroleiloes\.com\.br)?(\/lotes\/(\d+)(\/[^"?#]+)?)"/g)) if (!out.has(m[2]) || m[3]) out.set(m[2], base + m[1]);
  if (site === 'freire') for (const m of h.matchAll(/<option[^>]*value="(\d+)"[^>]*>\s*LOTE\s+\w+/gi)) out.set(m[1], `${base}/leilao/lote/${m[1]}`);
  if (site === 'celso') for (const c of h.split('<div class="item">').slice(1)) {
    const m = c.match(/href="(\/lote\/(\d+)\/[^"]+)"/);
    if (m && !/<p>\s*SUCATA|\|\s*SUCATA/i.test(c)) out.set(m[2], base + m[1]);
  }
  // O endereço do lote não diz o que ele é: o título do cartão vai depois do "#", só para `candidataVeiculo` decidir se abre.
  if (site === 'rossi') for (const m of h.matchAll(/<a class="text-center font-16" href="[^"]*\/lote\/detalhe\/(\d+)[^"]*">([\s\S]*?)<\/a>/g)) {
    out.set(m[1], `${base}/lote/detalhe/${m[1]}#${encodeURIComponent(textoDe(m[2]).trim())}`);
  }
  if (site === 'daux') {
    const nome = textoDe((h.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
    for (const c of h.split(/id="lotes"/).slice(1).join('').split(/<li>/i).slice(1)) {
      const id = (c.match(/\/leilao\/lote\/(\d+)/) || c.match(/name='id_lote_(\d+)'/) || [])[1];
      const titulo = textoDe((c.match(/class="titulo_lote"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || '').replace(/[\s(]+$/, '').trim() || nome;
      if (id) out.set(id, `${base}/leilao/lote/${id}#${encodeURIComponent(titulo)}`);
    }
  }
  const comCampos = (id, url, campos) => out.set(id, `${url}#${encodeURIComponent(campos.map((x) => String(x || '').replace(/\|/g, '/').trim()).join('|'))}`);
  if (site === 'camila') for (const c of h.split('class="box-status"').slice(1)) {
    const m = c.match(/href="?detalhe-lote\/(\d+)\/(\d+)/), t = textoDe((c.match(/class="descricao">([\s\S]*?)<\/p>/) || [])[1] || '');
    const datas = [...textoDe(c).matchAll(/\d{2}\/\d{2}\/\d{4}(?:\s*as\s*\d{2}:\d{2})?/g)].map((x) => x[0]);
    if (m && /em aberto/i.test(c.slice(0, 900))) comCampos(`${m[1]}-${m[2]}`, `${base}/detalhe-lote/${m[1]}/${m[2]}`, [t, datas[0], datas[1]]);
  }
  if (site === 'mn') for (const m of h.matchAll(/<h2[^>]*>\s*LOTE\s*:?\s*([\s\S]*?)<\/h2>(?:(?!<h2)[\s\S])*?\/show\/lot\/(\d+)"/gi)) {
    const nome = textoDe(m[1]).replace(/^[\d.]+[A-Z]?\s*[-–]\s*(?:\d+\s*[-–]\s*)?/, '').trim();
    comCampos(m[2], `${base}/show/lot/${m[2]}`, [nome]);
  }
  if (site === 'favareto') {
    const dia = dataBr(textoDe((h.match(/<h3>([\s\S]*?)<\/h3>/) || [])[1] || ''));
    if (dia && !passou(dia.replace(/T.*/, 'T23:59:00-03:00'), agora)) for (const c of h.split(/<tr id='\d+' class='lista-lotes/).slice(1)) {
      const m = c.match(/tela_lance\((\d+),(\d+)\)/), cel = (r) => textoDe(decodificarEntidades((c.match(new RegExp(`id='${r}'[^>]*>([^<]*)`)) || [])[1] || '')).trim();
      const estado = cel('estadobem');
      if (m && !/sucata|desmontad/i.test(estado) && num(cel('VL\\d+')) > 0) comCampos(`${m[1]}-${m[2]}`, `${base}/lance/${m[1]}/${m[2]}/`, [cel('obs1'), cel('VL\\d+'), dia.slice(0, 10), estado]);
    }
  }
  if (site === 'publico') for (const x of lotesDoPublico(h)) comCampos(`${x.Leilao}-${x.Lt}-${x.Slt}`, `${base}/DetalheLote.aspx?Leilao=${x.Leilao}&Lote=${x.Lt}&Sublote=${x.Slt}`, [x.Desc]);
  // Vai depois do "#": título|valor|encerramento|cidade. "Lance Mínimo" no site é o INCREMENTO; o preço é o "Valor Atual".
  if (site === 'arremate') for (const c of h.split('class="meu-card').slice(1)) {
    const t = textoDe(`<i ${c}`), id = (c.match(/detalhes\/(\d+)/) || [])[1], titulo = ((t.match(/ITEM:\s*(.+?)\s+In[íi]cio\b/) || [])[1] || '').trim();
    if (!id || out.has(id) || !titulo || /\bteste\b|\bgado\b|bovin/i.test(titulo)) continue;
    const dia = (r) => ((t.match(new RegExp(`${r}\\s+(\\d{2}/\\d{2}/\\d{4})`)) || [])[1] || '').split('/').reverse().join('-');
    const ini = dia('In[íi]cio'); let fim = dia('Final') || ini;
    if (fim < ini) fim = ini.slice(0, 4) + fim.slice(4); // "Início 12/02/2027 · Final 24/02/2026": ano digitado errado (o edital diz 2027)
    const campos = [titulo, (t.match(/Valor Atual\s+R\$\s*([\d.,]+)/) || [])[1] || '', fim, (t.match(/\bCidade\s+(.+?)\s+Valor Atual/) || [])[1] || ''];
    out.set(id, `${base}/detalhes/${id}#${encodeURIComponent(campos.map((x) => x.replace(/\|/g, '/')).join('|'))}`);
  }
  return out;
}
export const detalhesDoCatalogo = (html, base, agora = new Date()) => {
  const site = siteDe(base);
  return site === 'carvalho' ? detalhesCarvalho(html, base, agora) : site === 'mayco' ? detalhesMayco(html, agora) : new Map();
};
export function candidataVeiculo(url) {
  const t = decodeURIComponent(String(url).split('#')[1] || '').split('|')[0];
  if (siteDe(url) === 'publico') return true; // a lista já vem da categoria de veículos do site
  if (siteDe(url) === 'valero') return !/\/lotes\/\d+\/./.test(url) || slugPareceVeiculo(url);
  if (siteDe(url) === 'favareto') return !/tatu|semeadora|plantadeira|pulverizador|trator|colheitadeira|plataforma de corte|plaina|empilhadeira|carregadeira|escavadeira/i.test(t);
  if (siteDe(url) === 'mn') return ehVeiculoInteiro(t) && !/\bterreno\b|im[óo]vel|\bcasa\b|sucata/i.test(t);
  if (siteDe(url) === 'daux') return /ve[íi]culo|motocic|autom[óo]vel|caminh|carro|\bmoto\b/i.test(t);
  if (siteDe(url) === 'arremate') return !/\b(?:apartamento|apto|casa|terreno|im[óo]vel|box|[áa]rea|campo|fra[çc][ãa]o)\b|\d\s+e\s+[A-Z]/i.test(t); // "CB500 e CG 125": dois bens num lote só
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
  const lp = u.match(/DetalheLote\.aspx\?Leilao=(\d+)\.(\d+)&Lote=(\d+)&Sublote=(\d+)/);
  if (lp) return `${lp[1]}${lp[2]}-${lp[3]}-${lp[4]}`;
  const par = u.match(/\/(?:detalhe-lote|lance)\/(\d+)\/(\d+)/);
  if (par) return `${par[1]}-${par[2]}`;
  return (u.match(/[?&]id=(\d+)/) || u.match(/\/(?:lotes?\/(?:detalhe\/)?|detalhes\/)(\d+)/) || u.match(/\/(\d+)\/?$/) || [])[1] || null;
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

const MARCA_DO_MODELO = [[/^(?:gol|golf|fox|voyage|saveiro|parati|polo|kombi|fusca)\b/i, 'VW'], [/^(?:fiorino|uno|palio|siena|strada|toro|doblo|argo)\b/i, 'FIAT'], [/^(?:celta|corsa|onix|prisma|s10|montana|cruze)\b/i, 'CHEVROLET'], [/^(?:fiesta|ka|ecosport|ranger|focus)\b/i, 'FORD']];
function detalheArremate(html, url, agora) {
  const [nome, valor, fim, cidadeCartao] = decodeURIComponent(String(url).split('#')[1] || '').split('|');
  const h = String(html || ''), i = h.indexOf('Tipo de Leil');
  if (!nome || !fim || i < 0) return null;
  // Uma linha por parágrafo, para tirar a que nomeia as partes do processo.
  const linhas = decodificarEntidades(h.slice(i).split(/Aguardando lances/)[0].replace(/<(?:br|\/p|\/div|\/li)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ')).split('\n')
    .map((x) => x.replace(/\s+/g, ' ').trim()).filter((x) => x && !/EXEQUENTE|EXECUTAD|@|^(?:Tipo de Leil|Valor Atual|Lance Atual|R\$$|In[íi]cio em)/i.test(x));
  const aviso = linhas.findIndex((x) => /^ATEN[ÇC][ÃA]O - Todas/i.test(x));
  const texto = (aviso < 0 ? linhas : linhas.slice(0, aviso)).filter((x) => !/^\S+\.pdf$|^Item:/i.test(x)).join('\n'), marca = (MARCA_DO_MODELO.find(([r]) => r.test(nome)) || [])[1];
  const ano = (nome.match(/\b(?:19[5-9]\d|20[0-3]\d)\b/) || texto.match(/\b(?:19[5-9]\d|20[0-3]\d)\b(?=[^\n]{0,40}placas)/) || [])[0];
  const lugar = `${nome}\n${texto}`.match(/\b(?:em|de)\s+((?:[A-ZÀ-Ú][a-zà-ÿ]+\s?){1,3}?)\s*[-–]\s*RS\b/);
  const cidade = (cidadeCartao || lugar?.[1] || '').trim() || null;
  const aval = reais((texto.match(/avalia(?:d[oa]|[çc][ãa]o)[^R\n]{0,60}R\$\s*([\d.,]+\d)/i) || [])[1]), atual = reais(valor);
  const noTitulo = nome.match(/\bENCERRA\b.*\bdia (\d{2})\/(\d{2})\/(\d{2})\b/i), dia = noTitulo ? `20${noTitulo[3]}-${noTitulo[2]}-${noTitulo[1]}` : fim;
  const fotos = [...new Set([...h.matchAll(/https:\/\/www\.arremate\.lel\.br\/fotos\/[^"'<>]+?\.(?:jpe?g|png|webp)/gi)].map((m) => encodeURI(m[0])))].filter((f) => !/semfoto/.test(f));
  return {
    titulo: marca ? `${marca}/${nome.split(/[;,]/)[0].replace(/\b(?:19[5-9]\d|20[0-3]\d)\b.*$/, '').trim()}${ano ? ` ${ano}/${ano}` : ''}` : nome,
    descricao: texto, cidade, estado: cidade ? 'RS' : null, 
    // O site abre o "Valor Atual" um incremento abaixo do mínimo (249.000 + 1.000 = a avaliação, que é o mínimo da 1ª praça).
    valor_minimo: atual < aval && atual > aval * 0.95 ? aval : atual, valor_avaliacao: aval,
    data_leilao: dia, modalidade: 'judicial', area_m2: extrairArea(texto) || 0, numero_matricula: numeroMatriculaDoTexto(texto) || null,
    link_edital: (h.match(/https:\/\/www\.arremate\.lel\.br\/arquivos\/[^"']+\.pdf/i) || [])[0] || null, fotos, link_foto: fotos[0] || null, encerrado: passou(`${dia}T23:59:00-03:00`, agora),
  };
}

function detalheDaux(html, url, agora) {
  const h = decodificarEntidades(String(html || '').replace(/&nbsp;/g, ' ')), t = textoDe(h);
  const titulo = ((t.match(/Descri[çc][ãa]o:\s*(.+?)\s*(?:Valor da Avalia[çc][ãa]o|Lance Inicial):/) || [])[1] || '').trim();
  const fim = dataBr((t.match(/ENCERRAMENTO:\s*([\d/]+\s*[àa]s\s*[\d:]+)/i) || [])[1]);
  if (!titulo || !fim) return null;
  // "Requerente: … Interessado: …" fica fora: começa no bem.
  const desc = ((t.match(/DESCRI[ÇC][ÃA]O DO LOTE\s+([\s\S]*?)(?:\(\s*Valor da Avalia|Voltar ao leil)/) || [])[1] || '').replace(/^[\s\S]*?(?=\bBem\s*:|\bIm[óo]vel\s*:|\bVe[íi]culo\s*:)/i, '').replace(/\b(?:Requerente|Requerido|Exequente|Executad[oa]|Interessad[oa]|Autor|R[ée]u)\s*:[^.]*\./gi, '').trim();
  // "Município de X, Comarca de Y/SC": vale o município. "emplacada em Lages/SC" não diz onde o veículo está.
  const municipio = (desc.match(/Munic[íi]pio de\s+([A-ZÀ-Ú][^,/.;]+)/) || [])[1];
  const soEmplacado = !/\bEM\s+[^,/]+\/\s*[A-Z]{2}\b/i.test(titulo) && /emplacad[oa]\s+em/i.test(desc);
  // Matrícula só a DO bem ("Matriculado … sob o nº"): a descrição cita as dos confrontantes.
  const matricula = (desc.match(/Matriculad[oa][^.;]{0,90}?\bsob\s+o?\s*n[º°o.]*\s*([\d.]*\d)/i) || [])[1] || null;
  const terreno = /^\s*(?:UM\s+)?TERRENO/i.test(titulo) ? (desc.match(/terreno[^.;]{0,60}?[áa]rea\s+(?:aproximada\s+)?de\s+([\d.]+(?:,\d+)?)\s*m²/i) || [])[1] : null;
  const uf = (titulo.match(/\/\s*([A-Z]{2})\b/) || desc.match(/[A-Za-zÀ-ÿ]\s*\/\s*([A-Z]{2})\b/) || [])[1];
  const cidade = (titulo.match(/\bEM\s+([^,/]+?)\s*\/\s*[A-Z]{2}\b/i) || desc.match(/([A-ZÀ-Ú][a-zà-ÿ]+(?:\s(?:d[aeo]s?\s)?[A-ZÀ-Ú][a-zà-ÿ]+)*)\s*\/\s*[A-Z]{2}\b/) || [])[1];
  const fotos = [...new Set([...h.matchAll(/(?:src|href)="(\/sistema\/sys\/arquivos\/lote_img\/[^"]+)"/gi)].map((m) => TENANTS.daux.base + m[1]))];
  const doc = (r) => { const m = h.match(new RegExp(`href="(/downloads/[^"]+)"[^>]*>\\s*[^<]*${r}`, 'i')); return m ? TENANTS.daux.base + m[1] : null; };
  return {
    titulo, descricao: desc || titulo, cidade: municipio ? municipio.trim() : cidade && !soEmplacado ? titleCase(cidade.trim()) : null, estado: UFS.has(uf) ? uf : null, valor_avaliacao: reais((t.match(/Valor da Avalia[çc][ãa]o:\s*R\$\s*([\d.,]+)/) || desc.match(/Avalia[çc][ãa]o em [\d/]+:\s*R\$\s*([\d.,]+)/) || [])[1]),
    valor_minimo: reais((t.match(/Lance Inicial:\s*R\$\s*([\d.,]+)/i) || [])[1]), data_leilao: fim.slice(0, 10), modalidade: /Tipo:\s*Judicial/i.test(t) ? 'judicial' : 'extrajudicial',
    area_m2: reais(terreno) || extrairArea(desc) || extrairArea(titulo) || 0, numero_matricula: matricula, link_edital: doc('Edital'), link_matricula: doc('Matr[íi]cula'),
    fotos, link_foto: fotos[0] || null, encerrado: /Leil[ãa]o Suspenso|\b(?:Arrematado|Encerrado|Cancelado)\b/i.test(t.split(/DESCRI[ÇC][ÃA]O DO LOTE/)[0]) || passou(fim, agora),
  };
}

/** Valero: status, valores e praças estão no quadro lateral; o anúncio repetido do Comprei (PGFN) já entra pela fonte dele. */
function detalheValero(html, url, agora) {
  const h = decodificarEntidades(String(html || '').replace(/&nbsp;/g, ' ')), quadro = h.split('class="vl-bid-panel"')[1];
  const nome = textoDe((h.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || '').replace(/^\s*(?:Lote|Item)\s+\w+\s*[-–—]\s*/i, '').trim();
  if (!quadro || !nome) return null;
  const q = textoDe(quadro.split(/Hist[óo]rico|class="vl-lote-lances"/)[0]);
  const status = textoDe((quadro.match(/class="vl-status-pill[^"]*">([\s\S]*?)<\/span>\s*(?:<span|<\/div>)/) || [])[1] || '').trim();
  const pracas = [...q.matchAll(/(?:\d\s*ª\s*Pra[çc]a|Pra[çc]a\s+[úu]nica)\s+(\d{2})\/(\d{2})\/(\d{2})\s+(\d{2}:\d{2})\s+R\$\s*([\d.,]+)/gi)]
    .map((m) => ({ data: `20${m[3]}-${m[2]}-${m[1]}T${m[4]}:00-03:00`, valor: reais(m[5]) }));
  const futuras = pracas.filter((p) => !passou(p.data, agora)), [p1, p2] = futuras.length ? futuras : pracas;
  const corpo = (h.match(/class="vl-lote-desc-body[^>]*>([\s\S]*?)(?:<aside|<div class="vl-lote-docs")/) || [])[1] || '';
  const desc = semPartes(textoDe(corpo.replace(/<\/(?:p|li|div)>|<br[^>]*>/gi, '. '))).replace(/(?:\s*\.){2,}/g, '.').trim();
  // "Rua X — Bairro - Sapucaí-Mirim, MG"; há lote com o quadro só com a rua ou sem ele — aí vale o "CIDADE/UF" do nome ou do texto.
  const endereco = textoDe((h.match(/Local do bem([\s\S]*?)(?:Ver mais|class="vl-bid-panel")/) || [])[1] || '').trim(), noLocal = endereco.match(/^(.*),\s*([A-Z]{2})$/);
  const achada = noLocal ? { cidade: noLocal[1].split(/\s+[-–—]\s+/).pop().trim(), estado: noLocal[2] } : cidadePorBarra(nome, desc);
  const fotos = [...new Set([...h.matchAll(/(?:data-full|src)="(https:\/\/www\.valeroleiloes\.com\.br\/storage\/lotes\/\d+\/fotos\/[^"]+)"/g)].map((m) => m[1]))];
  const docs = [...h.matchAll(/<a href="([^"]+\/documentos\/[^"]+)"[^>]*>\s*<span><span class="name">([^<]*)/g)].map((m) => ({ url: m[1], nome: m[2].trim() }));
  // A lista é do leilão inteiro: com mais de uma matrícula, só a do número citado no lote.
  const varias = docs.filter((d) => /matr[íi]c/i.test(d.nome)).length > 1;
  return {
    ...montarDocumentos(docs, { texto: `${nome} ${desc} ${textoDe(h).match(/,\s*[A-Z]{2}\s+Matr[íi]cula\s+[\d.]*\d/)?.[0] || ''}`, soUmLote: !varias }),
    titulo: nome, cidade: achada.cidade || null, estado: UFS.has(achada.estado) ? achada.estado : null,
    // Com depositário nomeado o endereço pode ser o do próprio devedor: não vai como local de vistoria.
    descricao: [desc || nome, endereco && !/deposit[áa]ri[oa]/i.test(desc) && `Local do bem: ${endereco}`].filter(Boolean).join('. '),
    valor_avaliacao: reais((q.match(/Avalia[çc][ãa]o\s+R\$\s*([\d.,]+)/i) || [])[1]),
    valor_minimo: p1?.valor || reais((q.match(/(?:Lance|Proposta)\s+(?:inicial|atual)\s+R\$\s*([\d.,]+)/i) || [])[1]),
    data_leilao: p1?.data || null, data_leilao_2: p2?.data || null, valor_minimo_2: p2?.valor && p2.valor !== p1.valor ? p2.valor : null,
    modalidade: /vl-badge[^>]*>\s*Venda direta/i.test(h) ? 'venda_direta' : /vl-badge[^>]*>\s*Extrajudicial/i.test(h) ? 'extrajudicial' : 'judicial',
    area_m2: extrairArea(`${nome} ${desc}`) || 0, numero_matricula: (textoDe(h).match(/,\s*[A-Z]{2}\s+Matr[íi]cula\s+([\d.]*\d)/) || [])[1] || null,
    fotos, link_foto: fotos[0] || null, naoImovel: slugPareceVeiculo(url),
    encerrado: !/^(?:aguardando|ativo|aberto|em andamento|em breve|em disputa)/i.test(status) || /comprei\.pgfn\.gov\.br\/anuncio/i.test(h) || (pracas.length > 0 && !futuras.length),
  };
}
const camposDe = (url) => decodeURIComponent(String(url).split('#')[1] || '').split('|');
/** Nome de proprietário no texto corrido ("registrado em nome de Fulano", "O executado FULANO DE TAL"). */
const semNomes = (t) => semPartes(t).replace(/(em nome(?: cadastral)? de)\s+["“]?[A-ZÀ-Ú][\wÀ-ÿ]+(?:\s+(?:d[aeo]s?\s+)?[A-ZÀ-Ú][\wÀ-ÿ]+)*["”]?/g, '$1 terceiro')
  .replace(/\b([Ee]xecutad[oa]|[Dd]eposit[áa]ri[oa])\s+(?:[A-ZÀ-Ú]{2,}\s*){2,}/g, '$1 ');

function detalheCamila(html, url, agora) {
  const [nome, d1, d2] = camposDe(url), h = decodificarEntidades(String(html || '').replace(/&nbsp;/g, ' ')), t = textoDe(h);
  const i = t.search(/DO OBJETO DO LEIL[ÃA]O|\bItem 1\s*:/i), data = dataBr(d1), data2 = dataBr(d2);
  if (!nome || !data) return null;
  // O texto do bem vem duas vezes na página (resumo e completo): fica o segundo, que é o inteiro.
  const cabeca = i < 0 ? '' : t.slice(i, i + 60), corpo = (i < 0 ? nome : t.slice(cabeca ? t.lastIndexOf(cabeca) : i)).split(/Informe seu login|Pol[íi]tica de seguran/i)[0].slice(0, 7500);
  const achada = cidadePorBarra(nome, corpo), fotos = [...new Set([...h.matchAll(/<img src="(https:\/\/sistema\.camilagaialeiloes\.com\.br\/app\/arquivos\/[^"]+\.(?:jpe?g|png|webp))"/gi)].map((m) => m[1]))];
  return {
    ...montarDocumentos(docsDoHtml(h)), titulo: nome.replace(/\.$/, ''), descricao: semNomes(corpo), cidade: achada.cidade || null, estado: UFS.has(achada.estado) ? achada.estado : null,
    valor_avaliacao: reais((t.match(/Valor de avalia[çc][ãa]o:\s*R\$\s*([\d.,]+)/i) || [])[1]), valor_minimo: reais((t.match(/Lance inicial:\s*R\$\s*([\d.,]+)/i) || [])[1]),
    data_leilao: data, data_leilao_2: data2, modalidade: 'judicial', area_m2: extrairArea(nome) || extrairArea(corpo) || 0, numero_matricula: numeroMatriculaDoTexto(corpo) || null,
    naoImovel: /^\s*(?:\d+\s*(?:\(\w+\)\s*)?)?(?:trator|ve[íi]culo|autom[óo]vel|m[áa]quina|colheitadeira)/i.test(nome) || !/im[óo]ve|terreno|casa|apartamento|lote|sala|ch[áa]cara|s[íi]tio|fazenda|gleba/i.test(`${nome} ${corpo.slice(0, 400)}`),
    fotos, link_foto: fotos[0] || null, encerrado: passou(data2 || data, agora),
  };
}

function detalheMn(html, url, agora) {
  const h = decodificarEntidades(String(html || '').replace(/&nbsp;/g, ' ')), t = textoDe(h), [doCartao] = camposDe(url);
  const campo = (r) => (t.match(new RegExp(`${r}\\s*:\\s*(.+?)\\s+(?:Status do lote|Tipo de leil|Avalia[çc]|Lance inicial|Incremento|Data\\s*:|<|< ANTERIOR|LOTE\\s*:)`, 'i')) || [])[1] || '';
  const corpo = textoDe((h.split(/DESCRI[ÇC][ÃA]O DETALHADA/i)[1] || '').split(/CLASSIFICA[ÇC][ÃA]O DE LANCES/i)[0].replace(/^[^<]*<\/h2>/i, '')).replace(/\*\s*(?:As fotos de divulga|LEIA ATENTAMENTE)[^*]*/gi, '').replace(/\s+/g, ' ').trim();
  if (!corpo && !doCartao) return null;
  const leilao = textoDe((h.match(/<h2[^>]*>\s*(LEIL[ÃA]O[\s\S]*?)<\/h2>/i) || [])[1] || ''), uf = (campo('Local do preg[ãa]o').match(/\/\s*([A-Z]{2})\b/) || [])[1];
  // "Local do pregão: NATAL/RN" é o auditório; o bem está no município que vende.
  const prefeitura = (leilao.match(/PREFEITURA(?:\s+MUNICIPAL)?\s+DE\s+([^\-–]+?)\s*(?:[-–]|PREFEITURA|$)/i) || [])[1];
  const ano = corpo.match(/\bANO\s*:?\s*((?:19|20)\d{2})(?:\s*\/\s*((?:19|20)\d{2}))?/i);
  const cru = String(doCartao || corpo.split(/[.;]/)[0]).trim(), nome = /^ve[íi]culo\b/i.test(cru) ? `${cru.replace(/^ve[íi]culo\s+/i, '').replace(/^WV\b/, 'VW').replace(/\s+,/g, ',').replace(/[,\s]+$/, '')}${ano ? ` ${ano[1]}/${ano[2] || ano[1]}` : ''}` : cru;
  const achada = prefeitura ? { cidade: titleCase(prefeitura.trim()), estado: uf } : cidadePorBarra(nome, corpo);
  const data = dataBr((t.match(/Data\s*:\s*(\d{2}\/\d{2}\/\d{4}\s*as\s*\d{2}:\d{2})/i) || t.match(/Data\s*:\s*(\d{2}\/\d{2}\/\d{4})/i) || [])[1]);
  const depois = h.split(/C[ÓO]DIGO DO LEIL[ÃA]O/i)[1] || '';
  const fotos = [...new Set([...depois.matchAll(/https:\/\/mnleilao\.com\.br\/storage\/images\/[^"]+?\.(?:jpe?g|png|webp)/gi)].map((m) => encodeURI(m[0])))];
  return {
    ...montarDocumentos(docsDoHtml(h).map((d) => ({ ...d, url: encodeURI(d.url) }))), titulo: nome.slice(0, 200), cidade: achada.cidade || null, estado: UFS.has(achada.estado) ? achada.estado : null,
    descricao: [corpo || nome, prefeitura ? `Comitente: órgão público (Prefeitura de ${titleCase(prefeitura.trim())}) — bem do próprio comitente` : leilao && `Leilão: ${leilao}`].filter(Boolean).join('. '),
    valor_avaliacao: reais((t.match(/Avalia[çc][ãa]o\s*:\s*R\$\s*([\d.,]+)/i) || [])[1]), valor_minimo: reais((t.match(/Lance inicial\s*:\s*R\$\s*([\d.,]+)/i) || [])[1]),
    data_leilao: data, modalidade: /judicia|tribunal|\bvara\b|justi[çc]a/i.test(leilao) && !/extrajudicial/i.test(leilao) ? 'judicial' : 'extrajudicial', area_m2: extrairArea(`${nome} ${corpo}`) || num((corpo.match(/medindo\s+([\d.,]+)\s*m²/i) || [])[1]) || 0,
    numero_matricula: numeroMatriculaDoTexto(corpo) || null, fotos, link_foto: fotos[0] || null, naoImovel: !/terreno|im[óo]vel|\bcasa|apartamento|pr[ée]dio|galp[ãa]o|\bsala\b|\bloja\b|fazenda|s[íi]tio|gleba/i.test(`${nome} ${corpo.slice(0, 300)}`),
    encerrado: !/^\s*(?:aberto|em breve|aguardando)/i.test(campo('Status do lote')) || passou(data, agora),
  };
}

/** `json` = a ficha que a página do lote carrega; preço, data e estado do bem vêm da lista (depois do "#"). */
function detalheFavareto(json, url, agora) {
  let x; try { x = JSON.parse(json); } catch { return null; } // padrao-ok: ficha ilegível = "sem detalhe", contado e relido
  const [nome, valor, dia, estado] = camposDe(url);
  if (!x?.veiculo || !valor || !dia || String(x.data || '').split('/').reverse().join('-') !== dia) return null;
  const fotos = Object.keys(x).filter((k) => /^foto\d+$/.test(k) && x[k]).map((k) => `${String(x.path_foto || '').replace(/\/?$/, '/')}${x[k]}`).filter((u) => /^https:\/\/.+\.(?:jpe?g|png|webp)$/i.test(u));
  const ano = String(x.ano || '').match(/^(\d{4})\/(\d{4})$/), sim = (v) => (v === 'SIM' ? 'sim' : v === 'NAO' ? 'não' : null);
  const linha = (r, v) => (String(v || '').trim() ? `${r}: ${String(v).trim()}` : null);
  return {
    titulo: `${String(x.veiculo).replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ').trim()}${ano ? ` ${ano[1]}/${ano[2]}` : ''}`,
    descricao: [nome, linha('Tipo', x.tipo), linha('Estado do bem', x.estado || estado), linha('Cor', x.cor), linha('Combustível', x.combustivel), linha('Odômetro', x.km && `${x.km} km`), linha('Chave', sim(x.ch)),
      linha('Ar-condicionado', sim(x.ar)), linha('Direção hidráulica', sim(x.dh)), linha('CRLV', x.crlv), linha('Prazo do documento (dias)', x.prazo_dut), linha('Despesas informadas', x.taxa && `R$ ${x.taxa}`), linha('Observação', textoDe(x.obs)),
      `Comitente: ${x.grupo}`, 'Endereço do pátio onde o veículo está armazenado: Rua Eduardo Pinto da Rocha, 4545, Sítio Cercado, Curitiba/PR', 'O site avisa que o lance inicial não é o preço mínimo de venda'].filter(Boolean).join('. '),
    valor_minimo: reais(valor), modalidade: 'extrajudicial', cidade: 'Curitiba', estado: 'PR', data_leilao: dia, fotos, link_foto: fotos[0] || null,
    encerrado: /sucata/i.test(`${x.estado} ${estado}`) || x.sct === 'S' || passou(`${dia}T23:59:00-03:00`, agora),
  };
}

/** `{ leiloes, lotes }` = a agenda e as categorias do site, juntadas pelo transporte (motor/fontes/sitesproprios.mjs). */
const RE_REPASSADO = /comprei|caixa econ/i;
function lotesDoPublico(json) {
  let d; try { d = JSON.parse(json); } catch { return []; } // padrao-ok: lista ilegível = 0 lote, e a saúde da fonte acusa
  const abertos = new Set((d.leiloes || []).filter((l) => !RE_REPASSADO.test(`${l.titulo} ${l.resumo}`) && !l.encerrado && l.status !== 'Encerrado').map((l) => l.id));
  return (d.lotes || []).filter((x) => abertos.has(x.Leilao));
}
/** O título diz "IMÓVEL 250,00 m²" ou "LOTE, RESIDENCIAL"; o que está construído só aparece no texto. null = o tipo sai do título, como nos outros sites. */
function tipoPublico(bem, texto) {
  if (/^LOTE\b/i.test(bem)) return 'terreno';
  if (/^CAMPO\b/i.test(bem)) return 'rural';
  if (!/^IM[ÓO]VE(?:L|IS)\b(?! RURAL)/i.test(bem)) return null;
  if (/\bapartamento n/i.test(texto)) return 'apartamento';
  if (/\b(?:im[óo]vel|[áa]rea|lote|ch[áa]cara) rural|\bINCRA\b|\bCCIR\b/i.test(texto)) return 'rural';
  if (/(?<!com a )\bcasa\b|\bresid[êe]ncia\b|pr[ée]dio residencial|\bsobrado\b/i.test(texto)) return 'casa';
  return /\bgalp[ãa]o\b|\bbarrac[ãa]o\b|pr[ée]dio comercial/i.test(texto) ? 'comercial' : null;
}
function detalhePublico(html, agora) {
  const linhas = decodificarEntidades(String(html || '').replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, '\n')).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const apos = (r) => { const i = linhas.indexOf(r); return i < 0 ? '' : linhas[i + 1] || ''; };
  const ini = linhas.lastIndexOf('Descrição'), pasta = (String(html).match(/\/Foto\/+\d{4}\/([\d.]+\/Lote\.\d+\.\d+)\//) || [])[1];
  const nome = (linhas[ini + 1] || '').split(' | ')[0].trim();
  if (ini < 0 || !nome || !apos('Status:')) return null;
  const local = nome.match(/^(.+?)\s*\(([A-Z]{2})\)\s*:\s*(.+)$/), bem = (local ? local[3] : nome).replace(/^(?:VE[ÍI]CULO|AUTOM[ÓO]VEL)\s+|\s*·\s*PLACA\b.*$/gi, '').trim();
  // O bloco "Venda … Intermediação" é o texto pronto para compartilhar e repete a ficha; das "Considerações" em diante é regra geral da venda.
  const corpo = linhas.slice(ini + 2), fim = corpo.findIndex((l) => /^(?:LeiloeiroPublico\.com\.br - Bot|Bot[õo]es dos Documentos|Condi[çc][õo]es Gerais|Considera[çc][õo]es Importantes|Visita[çc][ãa]o$|Hist[óo]rico de Lances)/i.test(l));
  const util = (fim < 0 ? corpo : corpo.slice(0, fim)).filter((l) => l !== linhas[ini + 1] && !(/^Descri[çc][ãa]o: /i.test(l) && corpo.some((o) => o !== l && o.includes(l.slice(11, 71)))) && !/^(?:Venda [\d.]+ \||Descri[çc][ãa]o do Bem:$|Acesse o |Foto do |Fa[çc]a sua proposta|Formalize |Oportunidade: |Ve[íi]culo em [^·]+·|Intermedia[çc][ãa]o:|Lance M[íi]nimo:|Valor de Avalia[çc][ãa]o: R\$.*\| 1º|•$|\*$)/i.test(l));
  const naVisita = linhas[linhas.lastIndexOf('Visitação') + 1] || '';
  const onde = local || naVisita.match(/^([^:.(]{3,60}?)\s*\(([A-Z]{2})\)/), cidade = onde && UFS.has(onde[2]) ? titleCase(onde[1]) : null, estado = cidade ? onde[2] : null;
  const visita = naVisita.split(/\.?\s*Consulte sobre/i)[0].replace(/^[^:]{3,60}\([A-Z]{2}\):\s*/, '').trim();
  const cabeca = linhas.slice(linhas.indexOf('Venda Pública:') + 1, linhas.indexOf('Título:')).join(' '), judicial = /\(\s*Judicial/.test(cabeca), direta = /Venda Direta/i.test(cabeca) || /V\. Direta/i.test(apos('Status:'));
  const texto = linhas.join('\n'), minimo = reais(apos('Oferta Mínima:'));
  const datas = linhas.flatMap((l, i) => (l === 'Data:' && /^\d/.test(linhas[i + 1] || '') ? [dataBr(linhas[i + 1])] : []));
  // "Oferta Mínima" já mostra o preço da 2ª praça; o da 1ª só está no texto.
  const valorDa = (n) => reais((texto.match(new RegExp(`${n}º Leil[ãa]o: \\d{2}/\\d{2}/\\d{4}[^R|\\n]{0,40}R\\$\\s*([\\d.,]+\\d)`)) || [])[1]);
  const pracas = datas.map((data, i) => ({ data, valor: (datas.length > 1 && valorDa(i + 1)) || minimo })), futuras = pracas.filter((p) => !passou(p.data, agora)), [p1, p2] = futuras;
  const arquivos = [...new Set([...String(html).matchAll(/https:\/\/arquivos\.leiloeiropublico\.com\.br\/[^"'<>\s]+/g)].map((m) => m[0]))];
  const doBotao = [...String(html).matchAll(/(https:\/\/arquivos\.leiloeiropublico\.com\.br\/(?:Mapa|Matricula)\/[^"'<>\s]+\.pdf)(?:(?!https:\/\/arquivos)[\s\S]){0,700}?Matr[íi]cula do Im[óo]vel/gi)].map((m) => m[1])[0]; // o arquivo da matrícula se chama "mapa.pdf" em parte dos lotes
  const matricula = doBotao || arquivos.find((u) => /\/Matricula\/.*\.pdf$/i.test(u)), edital = arquivos.find((u) => /\/Edital\/.*\.pdf$/i.test(u));
  const fotos = pasta ? arquivos.filter((u) => /\/Foto\//.test(u) && u.includes(`/${pasta}/`) && /\.(?:jpe?g|png|webp)$/i.test(u) && !/\/1a\.jpg$/i.test(u)) : [];
  const corrido = util.join('\n');
  return {
    ...montarDocumentos([matricula && { nome: 'Matrícula do imóvel', url: matricula }, edital && { nome: 'Edital', url: edital }].filter(Boolean)),
    titulo: cidade ? `${bem} - ${cidade}/${estado}` : bem, tituloVeiculo: bem, cidade, estado,
    descricao: [bem, semNomes(corrido), visita && !/deposit[áa]ri[oa]/i.test(corrido) && `Local do bem: ${visita}`, `Comitente: ${apos('Comitente:').replace(/\s*\([\d.]+\)$/, '')}`, judicial && direta && 'Venda direta judicial'].filter(Boolean).join('. '),
    valor_avaliacao: reais(apos('Valor de Avaliação:')), valor_minimo: p1?.valor || minimo, valor_minimo_2: p2 && p2.valor !== p1.valor ? p2.valor : null,
    // Venda direta: "Até 01/03/2027" é o prazo do anúncio, renovado pelo site, e não data de leilão.
    data_leilao: direta ? null : p1?.data || null, data_leilao_2: direta ? null : p2?.data || null, modalidade: direta ? 'venda_direta' : judicial ? 'judicial' : 'extrajudicial',
    area_m2: extrairArea(bem) || extrairArea(corrido.split(/[ÔôOo]nus\b|hipoteca|penhora/i)[0]) || 0, tipo: tipoPublico(bem, corrido), numero_matricula: numeroMatriculaDoTexto(corrido) || null,
    fotos, link_foto: fotos[0] || null, encerrado: !/^(?:Em V\. Direta|Lances Abertos|Aguarda Lance|Aberto|Em preg|Em breve)/i.test(apos('Status:')) || (!direta && pracas.length > 0 && !futuras.length),
  };
}

/** Nome e CPF das partes do processo não vão ao app; "com o depositário" fica, porque diz onde o bem está. */
const semPartes = (t) => String(t || '')
  .replace(/\s*\(\s*(?:CPF|CNPJ)[^)]*\)/gi, '').replace(/\b(?:CPF|CNPJ|CIC|RG)\b[^\d.;]{0,12}[\d./-]{6,}/gi, '')
  .replace(/\b(?:Propriet[áa]ri[oa]s?|Exequentes?|Executad[oa]s?|Requerentes?|Requerid[oa]s?|Credor(?:a|es)?|Devedor(?:a|es)?)\s*:\s*[^.;]*(?:[.;]|$)/gi, '')
  .replace(/\b(Deposit[áa]ri[oa])\s*:\s*[^.;]*/gi, '$1 nomeado(a) nos autos').replace(/\s+/g, ' ').trim();

export function parseDetalhe(html, url, opts) {
  const agora = opts?.agora || new Date(), site = siteDe(url);
  if (site === 'valero') return detalheValero(html, url, agora);
  if (site === 'camila') return detalheCamila(html, url, agora);
  if (site === 'mn') return detalheMn(html, url, agora);
  if (site === 'favareto') return detalheFavareto(html, url, agora);
  if (site === 'publico') return detalhePublico(html, agora);
  return site === 'freire' ? detalheFreire(html, url, agora) : site === 'celso' ? detalheCelso(html) : site === 'rossi' ? detalheRossi(html, url, agora) : site === 'arremate' ? detalheArremate(html, url, agora) : site === 'daux' ? detalheDaux(html, url, agora) : null;
}
/** Título de veículo: na Rossi o cartão mistura nome e ficha; nos outros já vem limpo. */
export function parseDetalheVeiculo(html, url, opts) {
  const det = parseDetalhe(html, url, opts);
  return det && siteDe(url) === 'rossi' ? { ...det, titulo: limparNome(det.titulo) || det.titulo } : det;
}
export function montarRow(url, det, tenant) {
  const row = montarRowDom(String(url).split('#')[0], det, tenant, idDaUrl(url), inferirTipo);
  return { ...row, ...(det.valor_minimo_2 ? { valor_minimo_2: det.valor_minimo_2 } : {}), ...(det.tipo ? { tipo: det.tipo } : {}) };
}
/** Veículo leva a galeria inteira (a tabela de imóveis não tem essa coluna) e o título sem "- Cidade/UF", que a leitura de marca tomava por "MARCA/MODELO". */
export const montarRowVeiculo = (url, det, tenant) => ({ ...montarRow(url, det, tenant), ...(det.tituloVeiculo ? { titulo: det.tituloVeiculo } : {}), ...(det.fotos?.length ? { fotos: det.fotos } : {}) });
