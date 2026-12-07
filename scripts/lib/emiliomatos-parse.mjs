/**
 * Parser puro do EMILIOMATOS (Superbid/MBV SSR) — SEM deps de supabase/brightdata, para
 * ser importado TANTO pelo scraper de produção QUANTO pelo validador de recon (mesma lógica
 * nos dois; nada de parser divergente entre o que valida e o que grava).
 *
 * PREÇO (mapeado no recon de 20/08, lote 98857): a página NÃO tem rótulo "Avaliação".
 * Mostra "OFERTA INICIAL À Vista R$ X" por PRAÇA (1ª praça ≈ avaliação; 2ª praça ≈ 50-60%)
 * e "Entrada de: R$ Y" / "+N Parcelas de R$ Z" (plano de pagamento — NÃO é o valor do lote).
 *   valor_avaliacao = maior OFERTA INICIAL (1ª praça)  |  valor_minimo = menor OFERTA (praça vigente)
 *   Se houver rótulo "Avaliação" explícito, ele tem prioridade.
 * STATUS: só ingerimos lote com praça ABERTA. "Praça Encerrada"/arrematado/deserto sem
 * nenhuma praça aberta/agendada = leilão morto → o scraper pula (não polui o acervo do cliente).
 */
import { extrairGenerico, extrairData, checarQualidade } from './scraper-core.mjs';
import { decodificarEntidades } from '../../api/_texto-imovel.js';

export const FONTE = 'EMILIOMATOS';
export const LEILOEIRO = 'Emílio Matos Leilões';
export const BASE = 'https://emiliomatosleiloes.com.br';

const num = s => parseFloat(String(s || '').replace(/[^\d.,]/g, '').replace(/\./g, '').replace(',', '.')) || 0;
const plaus = v => (v >= 1000 && v <= 500_000_000) ? v : 0;

export function inferirTipo(titulo = '', url = '') {
  const t = (titulo + ' ' + url).toLowerCase();
  if (/apartament|apto|flat|kitnet|studio/.test(t)) return 'apartamento';
  if (/fazenda|s[íi]tio|ch[áa]cara|rural/.test(t)) return 'rural';
  // "Lote - Garden Ville" na URL /imoveis/lote-residencial/... caía em 'casa' pelo "residenc" (18/10).
  if (/^\s*lote\b|\/lote-(?:residencial|comercial|industrial)\//.test(t)) return 'terreno';
  if (/casa|sobrado|residenc/.test(t)) return 'casa';
  if (/comercial|loja|sala|gal[pã]|pr[ée]dio|escrit[óo]rio|andar|industrial/.test(t)) return 'comercial';
  if (/terreno|lote|gleba|[áa]rea/.test(t)) return 'terreno';
  return 'outros';
}

// Só lote INDIVIDUAL: /imoveis/<tipo>/<slug>-<ID> (exige subpath após /imoveis/).
// /imoveis-<slug>-<id> (sem barra) é carteira/rede (agrupa vários) → ignorado.
export function extrairUrlsDeLote(html, base = BASE) {
  const urls = new Map();
  for (const m of html.matchAll(/href=["'](\/imoveis\/[^"']+?-(\d{4,}))["']/gi)) {
    try { urls.set(m[2], new URL(m[1], base).href); } catch { /* skip */ }
  }
  return urls;
}
export const idDaUrl = url => (String(url).match(/-(\d{4,})(?:[/?#]|$)/) || [])[1] || String(url).replace(/[?#].*/, '').split('/').filter(Boolean).pop();

// Cidade/UF. Palavra de cidade = Capitalizada OU conector minúsculo (de/do/da/dos/das/e),
// para pegar "Águas Lindas de Goiás", "Três Corações". PRIORIDADE ao TÍTULO (formato
// Superbid "<desc>, Cidade/UF"): pega o ÚLTIMO "Cidade/UF" do título — o corpo tem "Comarca
// de Brasília/DF" (foro), que NÃO é a cidade do imóvel e enganava o parser antigo.
const RE_CIDADE_UF = /([A-ZÀ-Ý][A-Za-zÀ-ÿ'.]+(?:\s+(?:de|do|da|dos|das|e|[A-ZÀ-Ý][A-Za-zÀ-ÿ'.]+)){0,4})\s*\/\s*([A-Z]{2})\b/g;
function pegaCidade(str) {
  const ms = [...String(str || '').matchAll(RE_CIDADE_UF)];
  if (!ms.length) return null;
  const m = ms[ms.length - 1];   // no título, o par cidade/UF fica no fim
  return { cidade: m[1].trim().replace(/\s+/g, ' ').replace(/^(?:de|do|da|dos|das|e)\s+/i, '').slice(0, 60), estado: m[2].toUpperCase() };
}
const limpaCid = c => c.trim().replace(/\s+/g, ' ').replace(/^(?:de|do|da|dos|das|e)\s+/i, '').slice(0, 60);
function cidadeUF(txt, titulo = '', descricao = '') {
  // 1) do TÍTULO (fonte confiável da cidade do IMÓVEL)
  const noTitulo = pegaCidade(titulo);
  if (noTitulo) return noTitulo;
  // 2) da DESCRIÇÃO (og:description costuma repetir "… em Cidade/UF")
  const noDesc = pegaCidade(descricao);
  if (noDesc) return noDesc;
  // corpo sem o FORO ("Comarca/Vara/Tribunal/Foro … /UF" — não é a cidade do imóvel)
  const limpo = String(txt || '').replace(/\b(?:comarca|vara|tribunal|foro|ju[íi]zo)[^.]{0,40}?\/\s*[A-Z]{2}\b/gi, ' ');
  // 3) ÂNCORA no imóvel: "Cidade/UF" seguida do contexto do lote (…, Cidade/UF Lote 1 Leilão…).
  //    Isso descarta o endereço do LEILOEIRO (Brasília/DF no rodapé), que NÃO precede "Lote/Leilão".
  const anc = limpo.match(/([A-ZÀ-Ý][A-Za-zÀ-ÿ'.]+(?:\s+(?:de|do|da|dos|das|e|[A-ZÀ-Ý][A-Za-zÀ-ÿ'.]+)){0,4})\s*\/\s*([A-Z]{2})\b(?=[^.]{0,45}?\b(?:lote|leil[ãa]o|pra[çc]a|edital|1[ªa]\s*pra|2[ªa]\s*pra)\b)/i);
  if (anc) return { cidade: limpaCid(anc[1]), estado: anc[2].toUpperCase() };
  // 4) "em/de/no/na Cidade/UF"
  const m = limpo.match(/\b(?:em|de|no|na)\s+([A-ZÀ-Ý][A-Za-zÀ-ÿ'.]+(?:\s+(?:de|do|da|dos|das|e|[A-ZÀ-Ý][A-Za-zÀ-ÿ'.]+)){0,4})\s*\/\s*([A-Z]{2})\b/);
  if (m) return { cidade: limpaCid(m[1]), estado: m[2].toUpperCase() };
  // 5) último recurso: 1º "Cidade/UF" solto no corpo já sem o foro
  RE_CIDADE_UF.lastIndex = 0;
  const bare = RE_CIDADE_UF.exec(limpo);
  if (bare) return { cidade: limpaCid(bare[1]), estado: bare[2].toUpperCase() };
  return { cidade: null, estado: null };
}
const limparTitulo = t => (t || '').replace(/\s*[-–|]\s*(?:Lance Inicial|Avalia[çc][ãa]o|Valor|Emilio Matos|Emílio Matos).*$/i, '').replace(/\s+/g, ' ').trim();

const MESES = { jan: 0, fev: 1, mar: 2, abr: 3, mai: 4, jun: 5, jul: 6, ago: 7, set: 8, out: 9, nov: 10, dez: 11 };
// Datas de PRAÇA do texto (dd/mm/aaaa e "dd de mês de aaaa"). Foca no contexto de leilão/praça
// quando dá; senão pega todas. (Só 20xx — evita "1ª"/CEPs.)
function datasPraca(txt) {
  const ds = [];
  const push = (dd, mm, yy) => { const d = new Date(+yy, +mm - 1, +dd); if (!isNaN(d)) ds.push(d); };
  for (const m of txt.matchAll(/(\d{1,2})\/(\d{1,2})\/(20\d{2})/g)) push(m[1], m[2], m[3]);
  for (const m of txt.matchAll(/(\d{1,2})\s+de\s+([a-zç]{3,})\s+de\s+(20\d{2})/gi)) {
    const mes = MESES[m[2].toLowerCase().slice(0, 3)]; if (mes != null) push(m[1], mes + 1, m[3]);
  }
  return ds;
}
// true = leilão morto (NÃO ingerir). DATA MANDA: se há praça FUTURA, está vivo (ainda que a 1ª
// praça já tenha encerrado). Só é morto se todas as datas são passadas, ou arrematado/deserto
// sem sinal de praça aberta. (Bug de 20/08: lotes com 2ª praça em 08/09/2026 eram marcados
// encerrados porque a 1ª dizia "Praça Encerrada" — a data desempata.)
export function estaEncerrado(txt, agora = new Date()) {
  const hoje = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate());
  const datas = datasPraca(txt);
  if (datas.some(d => d >= hoje)) return false;            // praça futura → vivo
  const arrematado = /arrematad|vendido|deserto|cancelad|suspenso/i.test(txt);
  const temAberto = /recebendo\s*lances|em\s*andamento|aberto\s*para\s*lances|aceita(?:ndo)?\s*lances|agendad/i.test(txt);
  if (arrematado && !temAberto) return true;
  if (datas.length && !datas.some(d => d >= hoje)) return true;   // só datas passadas → morto
  // sem datas legíveis: cai no rótulo (conservador)
  const temMorto = /pra[çc]a\s*encerrada|leil[ãa]o\s*encerrado|encerrado/i.test(txt);
  return temMorto && !temAberto;
}

export function parseDetalhe(html, url) {
  const base = extrairGenerico(html, url) || {};
  const txt = decodificarEntidades(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');

  // OFERTAS INICIAIS (lance por praça). Exclui Entrada/Parcela por casar SÓ o rótulo "oferta".
  const ofertas = [];
  for (const m of txt.matchAll(/oferta\s*inicial[^R]{0,25}R\$\s*([\d.]+,\d{2})/gi)) ofertas.push(num(m[1]));
  if (!ofertas.length) for (const m of txt.matchAll(/lance\s*(?:inicial|m[íi]nimo|atual)[^R]{0,25}R\$\s*([\d.]+,\d{2})/gi)) ofertas.push(num(m[1]));
  // Layout de 10/2026 (recon 18/10): sem "oferta inicial" no card — o valor vem como "Próxima Oferta R$ X"
  // (sem lance ainda = o lance mínimo da praça vigente). A página do lote tem UM só (conferido).
  if (!ofertas.length) for (const m of txt.matchAll(/pr[óo]xim[ao]\s*(?:oferta|lance)[^R]{0,25}R\$\s*([\d.]+,\d{2})/gi)) ofertas.push(num(m[1]));
  const ofUnq = [...new Set(ofertas.map(plaus).filter(Boolean))];
  const aval = plaus(num((txt.match(/(?:avalia[çc][ãa]o|valor\s+de\s+avalia)[^R]{0,25}R\$\s*([\d.]+,\d{2})/i) || [])[1]));
  const valor_avaliacao = aval || (ofUnq.length ? Math.max(...ofUnq) : 0);
  const valor_minimo = ofUnq.length ? Math.min(...ofUnq) : (aval || 0);

  // GATE DE PRAÇA (09/09, mesmo achado do BAYIT: praça com data ⇒ nunca venda direta, regra
  // literal do dono). ofUnq (ofertas/lances rotulados, já extraídos acima) é o sinal — achar
  // um valor de oferta/lance inicial é a assinatura de praça formal, incompatível com venda direta.
  const temPraca = ofUnq.length > 0;
  // "judicial" solto NÃO serve (recon 18/10): a página traz o filtro "Judicial (17)" do menu, o nome da
  // plataforma "Bomvalor Judicial" e cláusulas de contrato ("decisão judicial", "notificação judicial ou
  // extrajudicial") — marcava judicial um leilão de seguradora (consolidação = extrajudicial). Só sinal FORTE.
  const judicialForte = /leil[ãa]o\s+judicial|hasta\s+p[úu]blica|processo\s*(?:n[ºo°.]?\s*)?\d{7}-\d{2}\.\d{4}|\d+[ªa]?\s*vara\b/i;
  const modalidade = judicialForte.test(txt) ? 'judicial'
    : /extrajudicial/i.test(txt) ? 'extrajudicial'
    : (!temPraca && /venda\s*direta/i.test(txt)) ? 'venda_direta' : 'extrajudicial';
  // ACHADO DO BLOCO 3 (03/09): mesmo defeito de scraper-soleon.mjs/scraper-rj.mjs (código da
  // mesma origem) — `[\d.]+,\d{2}` exige decimal colado, e o fallback `\d+` (sem ponto) casava
  // só os últimos 3 dígitos de um número com milhar. Padrão correto: 1-3 dígitos + grupos de
  // milhar de 3 dígitos, decimal opcional.
  // `\b` depois de "²" nunca casa ("²" e o espaço seguinte não são caractere de palavra): "150 m²" saía área 0.
  // Título primeiro ("Apto A.T. 150 m²"): o corpo do layout de 10/2026 traz "Área Total: 0.00m2" antes de tudo.
  const RE_AREA = /(\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?)\s*m[²2](?![a-z0-9])/i;
  const area = num((String(base.titulo || '').match(RE_AREA) || [])[1]) || num((txt.match(RE_AREA) || [])[1]);
  const { cidade, estado } = cidadeUF(txt, base.titulo || '', base.descricao || '');
  const mat = (txt.match(/matr[íi]cula[^\d]{0,20}([\d.\-\/]{2,})/i) || [])[1] || null;

  const docs = [];
  for (const m of html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = m[1]; const label = decodificarEntidades((m[2] || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (/\.pdf(\?|#|$)/i.test(href) || /edital|matr[íi]cula|laudo/i.test(label)) {
      let abs; try { abs = new URL(href, url).href; } catch { continue; }
      docs.push({ url: abs, label: label.slice(0, 60) });
    }
  }
  const findDoc = re => (docs.find(d => re.test(d.label) || re.test(d.url)) || {}).url || null;
  const anexos = docs.map(d => ({ tipo: /matr[íi]cula/i.test(d.label + d.url) ? 'matricula' : (/edital/i.test(d.label + d.url) ? 'edital' : (/laudo/i.test(d.label + d.url) ? 'laudo' : 'outro')), nome: (d.label || 'Documento').slice(0, 80), url: d.url }));

  return {
    titulo: limparTitulo(base.titulo).slice(0, 180) || null,
    cidade, estado, link_foto: base.link_foto,
    valor_avaliacao, valor_minimo, ofertas: ofUnq,
    modalidade, area_m2: area,
    // 500→2000 (17/09) →8000 (20/09, mesmo motivo do PECINI): 2000 ainda truncava em produção.
    descricao: (base.descricao || '').slice(0, 8000) || null,
    data_leilao: base.data_leilao || extrairData(html),
    numero_matricula: mat,
    link_edital: findDoc(/edital/i), link_matricula: findDoc(/matr[íi]cula/i),
    anexos,
    encerrado: estaEncerrado(txt),
  };
}

/**
 * `tenant` (29/08): o parser era de UM leiloeiro. A triagem da JUCEMG achou 11 sites rodando
 * esta MESMA plataforma (Superbid/MBV white-label) sem bloquear o acesso grátis — 11 fontes por
 * meio dia de trabalho, o melhor retorno por hora do backlog. Sem tenant, tudo continua
 * exatamente como estava: EMILIOMATOS não muda de `fonte` nem de `fonte_id`, e nenhuma linha do
 * acervo é reescrita.
 */
export function montarRow(url, det, tenant = null) {
  const va = det.valor_avaliacao || 0, vm = det.valor_minimo || 0;
  const id = idDaUrl(url);
  const fonte = tenant?.fonte || FONTE;
  // `det.leiloeiro` (07/12): lote de EVENTO EM REDE BomValor exibido no site do Emílio é conduzido por OUTRO leiloeiro
  // (o edital diz quem). Só o coletor de veículos preenche; sem ele, vale o do tenant, como sempre.
  const leiloeiro = det.leiloeiro || tenant?.leiloeiro || LEILOEIRO;
  // O id tem de carregar o tenant quando vários dividem a mesma `fonte` — ver `idFonte` no
  // runner. Sem isso o lote 100 de um sobrescreveria o lote 100 do outro, sem erro nenhum.
  const fonteId = tenant?.chaveTenant
    ? `${fonte.toLowerCase()}_${tenant.chaveTenant}_${id}`
    : `${fonte.toLowerCase()}_${id}`;
  return {
    fonte, fonte_id: fonteId,
    titulo: det.titulo || `Imóvel ${leiloeiro} ${id}`,
    tipo: inferirTipo(det.titulo || '', url),
    modalidade: det.modalidade,
    cidade: det.cidade || null, estado: det.estado || null,
    valor_avaliacao: va, valor_minimo: vm, area_m2: det.area_m2 || 0,
    descricao: det.descricao,
    link_edital: det.link_edital || url, url_lote: url, link_foto: det.link_foto || null,
    numero_matricula: det.numero_matricula, link_matricula: det.link_matricula, anexos: det.anexos,
    leiloeiro, data_leilao: det.data_leilao || null, forma_pagamento: 'a_vista',
    ativo: true,
    viavel: va > 0 ? (1 - vm / va) >= 0.3 : null,
    score_viabilidade: va > 0 ? Math.min(100, Math.round((1 - vm / va) * 150)) : 30,
    desconto_percentual: va > 0 ? Math.round((1 - vm / va) * 100) : null,
    atualizado_em: new Date().toISOString(),
  };
}

export { checarQualidade };
