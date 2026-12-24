/**
 * GET /api/enriquecer-lote?imovel_id=...   (logado)
 * On-demand: ao abrir a tela de um imóvel de leiloeiro, vasculha a PÁGINA DO LOTE
 * atrás de matrícula, edital, regras de venda, demais anexos e foto — e grava no
 * imóvel. Cada leiloeiro guarda esses arquivos em lugares diferentes, então
 * varremos o HTML/JSON inteiro (ver _doc-scan.js) em vez de seletor por site.
 *
 * Fonte CEF (Caixa) é ignorada: lá os links são determinísticos (caixa.js) e o
 * IP do servidor é bloqueado. Fontes de leiloeiro que barram o servidor caem no
 * Bright Data (sob teto semanal). Só revisita se ainda não enriquecido (ou ?forcar=1).
 */
export const config = { runtime: 'nodejs', maxDuration: 30 };

import { ehLjud, paginaEncerradaLjud } from './_resultado-ljud.js';
import { getUser, getUserRoleById } from './_auth.js';
import { podeVerLeiloeiro, ROLES_EQUIPE } from './_leiloeiro-acesso.js';
import { buscarViaBrightData } from './_brightdata.js';
import { buscarViaProxyIsp } from './_brightdata-isp-node.js';
import { hostExternoSeguro, fetchExternoSeguro } from './_allowed-hosts.js';
import { vasculharDocumentos, chaveDocCanonica , ehDocumento } from './_doc-scan.js';
import { extrairRegistroMatricula } from './_registro-matricula.js';
import { extrairDescricaoDoCorpo, extrairAreaM2, decodificarEntidades } from './_texto-imovel.js';
import { carregarPDFParse } from './_pdf-safe.js';
import { normalizarDatasPorExtenso } from './_data-br.js';

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function sb(path, opts = {}) {
  return fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}

// fetch direto; se 403/erro → Bright Data (desbloqueia fontes que barram o servidor).
// `semBrightData` (03/09): permite ao chamador pedir SÓ o caminho grátis — usado por crons
// batch que já esgotaram o teto de requisições PAGAS da própria rodada (ver
// `enriquecer-backfill-cron.js`), para que o item ainda tente o fetch direto (custo zero)
// em vez de ser pulado inteiro. Sem isto, um teto por rodada só poderia ser aplicado
// contando TODAS as tentativas (inclusive as que teriam resolvido de graça via direto),
// jogando fora acervo que não custava nada.
// `proposito` (03/09): 'geral' (default) é a subcota dos CRONS de fundo
// (enriquecer-datas-cron.js, enriquecer-backfill-cron.js — nenhum dos dois passa este
// parâmetro, então continuam caindo aqui sem mudança). O handler on-demand deste MESMO
// arquivo (quando o cliente abre a tela do imóvel) passa 'geral_cliente' explicitamente —
// subcota irmã, separada em 03/09 para o cliente nunca ficar sem enriquecimento por causa
// do backlog dos crons de fundo (ver brightdata_separa_geral_cliente_do_geral_cron.sql).
// `tentarProxyIsp` (22/09, pedido do dono): quando a sub-cota do Web Unlocker recusar
// (semCota), tenta o proxy ISP (custo fixo por IP+tráfego, fora desse freio — ver
// _brightdata.js) ANTES de desistir. OPT-IN por chamador: por padrão nada muda (o freio de
// cota continua sendo a única defesa), só liga explicitamente onde o custo fixo compensa —
// hoje só apurar-resultado-leilao-cron.js pros veículos (831 SUPERBID no backlog, 25/dia de
// sub-cota nunca dariam conta). "Caso não funcione, usa as cotas": o proxy nunca lança —
// falha de qualquer natureza (não configurado, rede, timeout) cai pro `sem_cota` de sempre.
// Home do site abre direto (2xx com corpo)? Uma chamada por host e por instância (cache em memória).
const _homeAbre = new Map();
async function homeAbreDireto(url, headers) {
  let origem;
  try { origem = new URL(url).origin; } catch { return false; }
  if (_homeAbre.has(origem)) return _homeAbre.get(origem);
  let ok = false;
  try {
    const r = await fetchExternoSeguro(`${origem}/`, { headers, signal: AbortSignal.timeout(8000) });
    ok = !!(r && r.ok && (await r.text().catch(() => '')).length > 500);
  } catch (e) {
    console.warn('[fetchLote] home de', origem, 'não abriu:', String(e?.message || e).slice(0, 80));
  }
  _homeAbre.set(origem, ok);
  return ok;
}

export async function fetchLote(url, { semBrightData = false, proposito = 'geral', tentarProxyIsp = false } = {}) {
  // Anti-SSRF: URL vinda do banco (url_lote/link_edital) — nunca alcança rede interna/metadados.
  if (!hostExternoSeguro(url)) return { html: '', finalUrl: url, via: 'bloqueado' };
  const h = { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'Accept-Language': 'pt-BR,pt;q=0.9' };
  let resp = null;
  try { resp = await fetchExternoSeguro(url, { headers: h, signal: AbortSignal.timeout(9000) }); } catch { resp = null; }
  if (resp && resp.ok) {
    const text = await resp.text().catch(() => '');
    if (text && text.length > 500) return { html: text, finalUrl: resp.url || url, via: 'direct' };
  }
  // 410 GONE (06/10): a fonte APAGOU a página — o LJUD faz isso com o lote de veículo depois do
  // leilão. É resposta definitiva, não falha: mandar ao Bright Data pagaria para ler o mesmo 410.
  // Só 410 (explícito); 404 continua indo ao fallback, porque há site que devolve 404 a robô.
  // Exceção (24/12): o 410 do LJUD traz a página INTEIRA, com "Vendido", valor e lances. Se o lote pedido está nela, lê.
  if (resp && resp.status === 410) {
    const corpo = ehLjud(url) ? await resp.text().catch(() => '') : '';
    if (corpo && paginaEncerradaLjud(corpo, url)) return { html: corpo, finalUrl: resp.url || url, via: 'direct' };
    return { html: '', finalUrl: url, via: 'gone' };
  }
  // 404 COM O SITE NO AR (13/12): a subcota `geral` (25/dia) esgotava TODO dia pagando para ler 404. Medido pelo
  // IP de casa em 13/12: 71 de 80 veículos de RENOVAR/JOAOEMILIO/DANIELGARCIA na fila de apuração davam 404 de
  // verdade (o leiloeiro apagou o lote depois do leilão) — o Bright Data só devolvia a mesma página de erro, e o
  // lote voltava à fila a cada rodada. A ressalva de cima continua valendo ("há site que devolve 404 a robô"),
  // então a prova é a HOME: se a página inicial do mesmo site abre direto para nós, o site não está barrando o
  // robô e o 404 é do lote. Home que não abre → segue para o fallback pago, como antes.
  if (resp && resp.status === 404 && !semBrightData && await homeAbreDireto(url, h)) {
    return { html: '', finalUrl: url, via: 'gone' };
  }
  if (semBrightData) return { html: '', finalUrl: url, via: 'fail' };
  // 19/08: era o `fetchViaBrightData` LEGADO, que devolve null tanto para "teto de cota"
  // quanto para "página vazia" — a forma #5 que o próprio _brightdata.js documenta como
  // resolvida. A recusa de ORÇAMENTO carimbava o lote como visitado (enriquecido_em) e o
  // jogava para o fim da fila. Agora ela chega NOMEADA (`semCota: true`) ao chamador.
  try {
    const bd = await buscarViaBrightData(url, { proposito });
    const text = await bd.text().catch(() => '');
    if (text) return { html: text, finalUrl: url, via: 'brightdata' };
  } catch (e) {
    // Bright Data chegou à página e ela respondeu 404/410 (13/12): já pagamos UMA vez para confirmar que o lote
    // sumiu. Devolver 'fail' recolocava o lote na fila e pagava de novo a cada rodada; 'gone' tira de vez.
    if (e?.motivo === 'http' && /^HTTP 4(04|10)\b/.test(String(e?.detalhe || ''))) return { html: '', finalUrl: url, via: 'gone' };
    if (e?.semCota) {
      if (tentarProxyIsp) {
        const respIsp = await buscarViaProxyIsp(url, { headers: h, timeoutMs: 20000 });
        if (respIsp && respIsp.ok) {
          const textIsp = await respIsp.text().catch(() => '');
          if (textIsp && textIsp.length > 500) return { html: textIsp, finalUrl: respIsp.url || url, via: 'proxy_isp' };
        }
      }
      return { html: '', finalUrl: url, via: 'sem_cota', semCota: true };
    }
  }
  return { html: '', finalUrl: url, via: 'fail' };
}

/**
 * Extrai o PAR de datas do lote: quando ABRE e quando ENCERRA.
 *
 * POR QUE MUDOU (achado do dono em 02/08, lote `gl_28450`): a versão anterior juntava todas as
 * datas ancoradas em "leilão/praça/..." e devolvia `Math.min` — a mais CEDO. Numa página que
 * publica "Início do leilão: 03/08/2026 00:00" e "Encerramento do leilão: 03/11/2026 15:00",
 * a mais cedo é sempre o INÍCIO. Guardávamos a data que menos importa e perdíamos o PRAZO PARA
 * DAR LANCE — e o app exibia "Data do leilão 03/08/26" num leilão aberto até novembro.
 *
 * Como faz agora: acha TODA data dd/mm/aaaa da página, olha as ~90 letras ANTES dela para saber
 * do que se trata e classifica em três baldes:
 *   • FIM     — "encerramento", "término", "limite", "2ª praça"  → é o prazo real;
 *   • INÍCIO  — "início", "abertura", "1ª praça";
 *   • NEUTRO  — só "leilão"/"data", sem dizer qual.
 * Regras: início = a mais cedo dos INÍCIO (ou dos NEUTROS); fim = a mais TARDE dos FIM (ou o
 * maior NEUTRO quando há dois ou mais, que é o caso clássico de 1ª/2ª praça sem rótulo).
 * A HORA é preservada no fim — "encerra 15:00" é informação que decide lance.
 *
 * Exigir uma palavra-âncora no contexto continua sendo o que impede pegar data solta do texto
 * (nº de alvará, data de matrícula). Sem âncora, a data é ignorada.
 *
 * DATA JÁ PASSADA (achado do dono, 07/08 — "continua com relatório disponível mesmo após o
 * leilão encerrado"): as datas anteriores a ontem eram DESCARTADAS aqui. A consequência era
 * silenciosa e grave: numa página que diz "Leilão encerrado em 22/07/2026", nada era extraído,
 * o lote ficava SEM DATA para sempre, e sem data o gate de leilão encerrado falha aberto — ou
 * seja, o lote vencido seguia oferecendo relatório. Agora a mais recente das datas passadas
 * volta em `encerradaEm`, num campo SEPARADO: quem grava decide se registra (o cron/ondemand
 * registram só quando não há nenhuma data futura, para nunca rebaixar um prazo bom).
 */
const RE_DATA_LOTE = /(\d{2})\/(\d{2})\/(\d{2,4})(?:[^0-9]{0,12}(\d{1,2})[:h](\d{2}))?/g;
// Início das seções de OUTROS lotes na página do lote (vitrine de similares). Ver extrairDatasLeilao.
const RE_OUTROS_LOTES = /\b(veja tamb[ée]m|im[óo]veis similares|lotes similares|im[óo]veis semelhantes|outros im[óo]veis|outros lotes|lotes relacionados|im[óo]veis relacionados|voc[êe] tamb[ée]m pode gostar|talvez voc[êe] goste|confira tamb[ée]m|veja outros|mais im[óo]veis|mais lotes)\b/i;
const CTX_ANCORA = /leil|pra[cçÇ]|encerr|in[íi]cio|inicio|abertura|t[eé]rmino|termino|licita|aliena|data/i;
// `fechamento` entrou em 23/08: é como a plataforma de Gustavo Reis/Valero/Sued Peter
// (fonte SUPORTE) rotula o PRAZO — "1ª Leilão Abertura 06/10 14:30 Fechamento 09/10 14:30".
// Sem ele, a janela de 90 caracteres antes da data pegava o "Abertura" da frase e TODAS as
// datas caíam no balde de início: `fim` saía nulo e o prazo para dar lance nunca era gravado.
// Medido nas 3 páginas amostradas da fonte, todas assim.
const CTX_FIM    = /encerr|t[eé]rmino|termino|fim d|final d|limite|at[ée] |fechamento|2[ªa°]?\s*pra[cç]a|segunda\s*pra[cç]a/i;
// ── AS DUAS METADES DO `CTX_FIM`, E POR QUE PRECISAM SER SEPARADAS (29/08) ──────────────
// `CTX_FIM` casa DUAS coisas que o negócio trata de forma oposta:
//   · um ENCERRAMENTO de verdade ("encerrará", "término", "fechamento", "até");
//   · o INÍCIO da 2ª praça ("2ª praça 10/09") — que é uma ABERTURA, não um fim.
// Como os dois caíam no mesmo balde, `datas.fim` era gravado em `data_leilao_2` — a coluna
// que, pelo schema, guarda o INÍCIO da 2ª praça. Um encerramento escrito numa coluna de
// início é a conflação que `praca_fim_prazo_real_de_lance.sql` criou as colunas para
// desfazer, e é por isso que `praca1_fim`/`praca2_fim` estavam em 1 lote de 30.622: o
// schema chegou e o produtor não.
// Separar aqui é o que permite gravar cada valor na coluna certa SEM DEDUZIR nada — a regra
// da migração é explícita: praça_fim só quando o documento diz que aquilo é encerramento.
const CTX_ENCERRAMENTO = /encerr|t[eé]rmino|termino|fim d|final d|limite|at[ée] |fechamento/i;
const CTX_PRACA_2      = /2[ªa°]?\s*pra[cç]a|segunda\s*pra[cç]a/i;
const CTX_INICIO = /in[íi]cio|inicio|abertura|come[cç]|1[ªa°]?\s*pra[cç]a|primeira\s*pra[cç]a|abre/i;

// Âncora ESTRITA, para ler datas do TEXTO DO EDITAL (não da página do lote): num edital a
// palavra "data" aparece o tempo todo ("a contar da data do pagamento"), então lá ela não
// serve de âncora — só valem as expressões que falam do ATO do leilão.
const CTX_ANCORA_ESTRITA = /leil|pra[cçÇ]|encerr|hasta|aliena|licita|t[eé]rmino|termino/i;

/**
 * Roteia as datas lidas para as colunas CERTAS — o produtor que faltava (29/08).
 *
 * Até hoje os dois chamadores faziam `patch.data_leilao_2 = datas.fim`, e `datas.fim` mistura
 * encerramento com abertura de 2ª praça (ver CTX_ENCERRAMENTO/CTX_PRACA_2). Resultado: um
 * ENCERRAMENTO gravado na coluna do INÍCIO da 2ª praça, e `praca1_fim`/`praca2_fim` — criadas
 * em 28/08 justamente para isso — vazias em 30.621 dos 30.622 lotes ativos.
 *
 * `data_fim` NÃO muda de valor com esta correção: o trigger `trg_data_fim_leilao` já faz
 * `greatest(praca2_fim, praca1_fim, data_leilao_2, data_leilao)`. O prazo continua o mesmo —
 * o que muda é a coluna que o carrega passar a dizer a verdade sobre o que ele é.
 *
 * A QUAL praça pertence o encerramento sai da ORDEM, e só quando a ordem sustenta: antes da
 * abertura da 2ª praça encerra a 1ª; a partir dela, encerra a 2ª. Sem 2ª praça conhecida, o
 * encerramento é da única praça que existe. Nada é inventado — o documento é que disse que
 * aquilo é um encerramento, e a migração é explícita: praça_fim nunca é deduzida.
 *
 * Nunca sobrescreve valor existente, como todo o resto deste arquivo.
 */
export function roteiarDatasPraca(datas, im = {}) {
  const patch = {};
  const ms = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? t : null; };
  if (datas?.praca2 && !im.data_leilao_2) patch.data_leilao_2 = datas.praca2;

  const enc = datas?.encerramento ? ms(datas.encerramento) : null;
  if (!enc) return patch;
  const inicioP2 = ms(patch.data_leilao_2 || im.data_leilao_2 || '');
  // A ABERTURA É O INSTANTE, NÃO O DIA (31/08). Isto fazia `slice(0, 10)` e cravava
  // `T00:00:00-03:00`: a guarda `enc >= inicioP1` comparava o encerramento contra a
  // MEIA-NOITE do dia do leilão, e chamava isso de "depois da abertura".
  //
  // Medido em 31/08, os dois únicos lotes do LJUD com `praca1_fim` preenchido — e os dois
  // errados, que é o placar inteiro: um leilão que abre 13:28 recebeu encerramento 13:00
  // (28 min ANTES), e outro que abre 09:16 recebeu 00:00 (9 h antes). Os dois passaram a
  // guarda porque 13:00 e 00:00 são, ambos, "depois da meia-noite". O invariante
  // `praca_fim_antes_do_inicio` pegou o desfecho; a guarda que devia ter impedido mediu
  // outra coisa e reportou com o nome de abertura — a forma #10.
  //
  // `data_leilao` é TEXT e vem nas DUAS formas: ISO completo (`2026-09-17T13:28:00-03:00`)
  // e data seca (`2026-09-03`). Só a segunda precisa da meia-noite construída — e ela
  // precisa MESMO, porque `Date.parse('2026-09-03')` assume UTC e recua para 21:00 do dia
  // anterior em BRT, afrouxando a guarda justamente onde ela deveria apertar.
  const inicioBRT = (v) => {
    const s = String(v || '');
    if (!s) return null;
    return /T\d{2}:\d{2}/.test(s) ? ms(s) : ms(`${s.slice(0, 10)}T00:00:00-03:00`);
  };
  const inicioP1 = inicioBRT(im.data_leilao) ?? inicioBRT(datas?.inicio);

  // EXISTE 2ª praça mas não consigo LER a abertura dela → não dá para dizer qual praça este
  // encerramento fecha, e chutar a 1ª seria dedução (a versão anterior desta função fazia
  // isso, e o teste pegou). Sem conseguir situar, não grava: coluna vazia é honesta, coluna
  // preenchida errada não levanta suspeita de ninguém.
  const haSegundaPraca = !!(patch.data_leilao_2 || im.data_leilao_2 || im.praca2_fim);
  if (haSegundaPraca && inicioP2 == null) return patch;

  if (inicioP2 != null && enc >= inicioP2) {
    // Encerramento da 2ª praça: na prática o ÚLTIMO instante em que se aceita lance.
    if (!im.praca2_fim) patch.praca2_fim = datas.encerramento;
  } else if (inicioP1 == null || enc >= inicioP1) {
    // 1ª praça (ou praça única). A guarda `enc >= inicioP1` evita gravar um encerramento
    // anterior à abertura — o invariante `praca_fim_antes_do_inicio` existe por causa disso,
    // e alimentar um alarme que acabamos de consertar seria o pior desfecho da mudança.
    if (!im.praca1_fim) patch.praca1_fim = datas.encerramento;
  }
  return patch;
}

/**
 * Corta o texto da página do lote no início da vitrine de OUTROS lotes ("Veja também",
 * "Imóveis similares"…), que traz as datas dos vizinhos (23/09, ZUK Alameda dos Lírios 196: o
 * 2º leilão de um apartamento de Barueri virou a 2ª praça do lote aberto). Só corta num marcador
 * que venha DEPOIS da 1ª data ancorada — marcador no menu/topo não apaga as datas do lote.
 */
// Cabeçalho INEQUÍVOCO de vitrine (30/09, GRUPOLANCE Osasco 28149): "Veja também Lotes que
// podem te interessar". A regra acima só corta DEPOIS da 1ª data ancorada — e nesta página o
// lote não publica data nenhuma, então nada era cortado e o 1º vizinho virou o prazo do lote
// (praça 1 "20/10", leilão "09/11"). Com o cabeçalho explícito, corta sempre.
const RE_OUTROS_LOTES_FORTE = /\b(?:veja tamb[ée]m\s+)?(?:lotes|im[óo]veis|bens) que (?:podem|pode) (?:te|lhe) interessar\b/i;

export function cortarOutrosLotes(txt, ancora = CTX_ANCORA) {
  const forte = txt.search(RE_OUTROS_LOTES_FORTE);
  if (forte > 0) txt = txt.slice(0, forte);
  RE_DATA_LOTE.lastIndex = 0;
  let x, primeira = -1;
  while ((x = RE_DATA_LOTE.exec(txt))) {
    if (ancora.test(txt.slice(Math.max(0, x.index - 90), x.index))) { primeira = x.index; break; }
  }
  RE_DATA_LOTE.lastIndex = 0;
  if (primeira < 0) return txt;
  const corte = txt.slice(primeira).search(RE_OUTROS_LOTES);
  return corte > 0 ? txt.slice(0, primeira + corte) : txt;
}

// LJUD (leiloesjudiciais.com.br) — leitor próprio (24/09, validação em seco antes do runner
// residencial). O genérico dava INÍCIO = HOJE nos 9 de 9 lotes (uma data do dia escondida no HTML)
// e, no fim, pegava os "Ciclos" de venda posteriores ("2º Ciclo - 19/11/2026") no lugar do
// "2º Encerramento - 20/10/2026". A página rotula as praças sem ambiguidade — lê só os rótulos.
export function datasLjud(txt) { // exportada (05/10, #98): os VEÍCULOS LJUD leem a data do detalhe pelo mesmo leitor
  const RE = /(?:(\d)\s*[º°ª]\s*)?Encerramento\s*-\s*(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/gi;
  // "Leilão - 03/11/2026 10:00" (07/10, lote 99369/217021 — leilão unificado do TRT-2, praça única):
  // a página não usa "Encerramento" e o lote ficava sem data. Só vale quando NÃO há rótulo de
  // Encerramento (que é o fim, e tem precedência); exige o " - dd/mm/aaaa" logo após a palavra,
  // então "710ª LEILÃO JUDICIAL" e "voltar para o leilão" não casam.
  const RE_LEILAO = /(?:(\d)\s*[º°ª]\s*)?Leil[ãa]o\s*-\s*(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/gi;
  const pracas = [];
  const achados = [...txt.matchAll(RE)];
  for (const m of (achados.length ? achados : [...txt.matchAll(RE_LEILAO)])) {
    const [, n, d, mo, y, hh = '12', mm = '00'] = m;
    const t = Date.parse(`${y}-${mo}-${d}T${hh}:${mm}:00-03:00`);
    if (Number.isFinite(t)) pracas.push({ n: Number(n || 1), dia: `${y}-${mo}-${d}`, iso: new Date(t).toISOString(), t });
  }
  // CICLOS (22/12, #766; ampliado em 24/12): rótulo "1º Ciclo - 08/01/2027 16:00" ou só "Ciclo - 11/03/2027 10:00".
  const RE_CICLO = /(?:\d+\s*[º°ª]\s*)?Ciclo\s*-\s*(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/gi;
  const lerCiclos = () => {
    const ciclos = [...txt.matchAll(RE_CICLO)]
      .map(([, d, mo, y, hh = '12', mm = '00']) => ({ dia: `${y}-${mo}-${d}`, t: Date.parse(`${y}-${mo}-${d}T${hh}:${mm}:00-03:00`) }))
      .filter(c => Number.isFinite(c.t) && c.t >= Date.now() - 86400000)
      .sort((a, b) => a.t - b.t);
    if (!ciclos.length) return null;
    const prox = ciclos[0], ult = ciclos[ciclos.length - 1];
    const fim = ult.t > prox.t ? new Date(ult.t).toISOString() : null;
    return { inicio: prox.dia, fim, encerradaEm: null, encerramento: new Date(ult.t).toISOString(), praca2: null, ciclo: true };
  };
  if (!pracas.length) {
    // Venda SÓ em ciclos, sem praça nenhuma (24/12: 43 veículos sem data).
    const ciclo = lerCiclos();
    if (ciclo) return ciclo;
    // Pregão que só anuncia "Abertura - 14/01/2027 09:00" (24 veículos do leilão 103129). Só vale no FUTURO: abertura
    // passada não diz que o leilão acabou.
    const ab = txt.match(/Abertura\s*-\s*(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/i);
    const t = ab ? Date.parse(`${ab[3]}-${ab[2]}-${ab[1]}T${ab[4] || '12'}:${ab[5] || '00'}:00-03:00`) : NaN;
    if (t > Date.now()) return { inicio: `${ab[3]}-${ab[2]}-${ab[1]}`, fim: null, encerradaEm: null, encerramento: new Date(t).toISOString(), praca2: null };
    return null;
  }
  const p1 = pracas.find(p => p.n === 1) || pracas[0];
  const p2 = pracas.find(p => p.n === 2) || null;
  const ultima = p2 || p1;
  if (ultima.t < Date.now() - 86400000) {
    // PRAÇAS VENCIDAS, VENDA DIRETA EM CICLOS (22/12, #766). Depois das praças a página publica
    // "1º Ciclo - 08/01/2027 16:00 … 4º Ciclo - 10/02/2027" e o lote segue "Aberto para Lance".
    // Ler só os Encerramentos dava encerradaEm = 11/12 e o lote caía como praça vencida todo dia
    // (a coleta religava pela API, que já traz o ciclo em dt_fechamento, e a releitura desligava de
    // novo): ~20% dos LJUD desligados estavam abertos. Ciclo futuro → próximo ciclo é a data do
    // lote e o último ciclo é o prazo. Ciclo só vale aqui: com praça futura, a praça manda (acima).
    const ciclo = lerCiclos();
    if (ciclo) return ciclo;
    return { inicio: null, fim: null, encerradaEm: ultima.dia, encerramento: ultima.iso, praca2: null };
  }
  return { inicio: p1.dia, fim: p2 ? p2.iso : null, encerradaEm: null, encerramento: ultima.iso, praca2: p2 ? p2.iso : null };
}

export function extrairDatasLeilao(html, { estrito = false } = {}) {
  const vazio = { inicio: null, fim: null, encerradaEm: null, encerramento: null, praca2: null };
  if (!html) return vazio;
  const ancora = estrito ? CTX_ANCORA_ESTRITA : CTX_ANCORA;
  // Data por extenso → dd/mm/aaaa (11/11, Cravo 12733: "1º Leilão no dia 21 de janeiro de 2027").
  let txt = normalizarDatasPorExtenso(html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' '));
  if (/leiloesjudiciais\.com\.br/i.test(html)) {
    // Sem os rótulos, NÃO cai no genérico: foi ele que gravou "hoje" como início.
    const semScript = html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ');
    return datasLjud(semScript) || vazio;
  }
  // A PÁGINA DO LOTE LISTA OUTROS LOTES (23/09). Na ZUK, depois do lote vem "Veja também" com
  // imóveis vizinhos, cada um com "1º leilão 28/09 às 14:03 · 2º leilão 05/10 às 14:03" — e o
  // extrator gravou essas datas como a 2ª praça (e o início) do lote aberto: o cliente leu
  // "encerramento 05/10" num lote que encerra 29/09 (Alameda dos Lírios 196). Corta o texto no
  // 1º marcador de outros lotes que vier DEPOIS da 1ª data ancorada — marcador no menu/topo
  // (antes de qualquer data do lote) não corta nada. Faltar data é melhor que data de vizinho.
  txt = cortarOutrosLotes(txt, ancora);
  const ontem = Date.now() - 86400000;
  const piso = Date.now() - 400 * 86400000;   // datas passadas ainda úteis (ver `passadas`)
  const limite = Date.now() + 730 * 86400000; // 2 anos: janelas de alienação passam de 1 ano
  // `fins` continua sendo a UNIÃO (encerramentos + aberturas de 2ª praça) para que `fim` —
  // já consumido por `data_fim` e pela tela — não mude de comportamento. Os dois baldes novos
  // são o que permite rotear cada valor para a coluna certa.
  const fins = [], inicios = [], neutros = [], passadas = [];
  const encerramentos = [], praca2s = [];
  let m;
  RE_DATA_LOTE.lastIndex = 0;
  while ((m = RE_DATA_LOTE.exec(txt))) {
    const ctx = txt.slice(Math.max(0, m.index - 90), m.index);
    if (!ancora.test(ctx)) continue;                         // data solta do texto: ignora
    const y = m[3].length === 2 ? '20' + m[3] : m[3];
    const hh = m[4] ? String(m[4]).padStart(2, '0') : '00';
    const mi = m[5] || '00';
    // -03:00 fixo: leiloeiro brasileiro publica em horário de Brasília.
    const t = Date.parse(`${y}-${m[2]}-${m[1]}T${hh}:${mi}:00-03:00`);
    if (isNaN(t) || t >= limite) continue;
    // Passado recente (até ~13 meses) fica guardado à parte: é o que revela que o leilão JÁ
    // ACONTECEU. Não entra nos baldes de início/fim para não contaminar o prazo.
    if (t < ontem) { if (t >= piso) passadas.push(t); continue; }
    if (CTX_FIM.test(ctx)) {
      fins.push(t);
      // Encerramento tem precedência: "1ª praça encerra em X" é um FIM, não uma abertura.
      if (CTX_ENCERRAMENTO.test(ctx)) encerramentos.push(t);
      else if (CTX_PRACA_2.test(ctx)) praca2s.push(t);
    }
    else if (CTX_INICIO.test(ctx)) inicios.push(t);
    else neutros.push(t);
  }
  const iso = (t) => new Date(t).toISOString();
  // O DIA sai no fuso de Brasília, não em UTC. As datas foram lidas da página como -03:00, então
  // qualquer horário a partir das 21h vira o dia seguinte no toISOString — um leilão que começa
  // "03/08 às 22:00" era gravado como 04/08 e o lote parecia aberto um dia a mais. Mesmo erro que
  // fez a tela anunciar "encerrado em 04/08" num leilão de 03/08 (lote Rua Ita 55).
  const dia = (t) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  // A data de encerramento só é afirmada quando NÃO há nenhuma data futura na página — com
  // uma futura por perto, a passada costuma ser a 1ª praça já vencida, e o lote segue vivo.
  const encerradaEm = (!fins.length && !inicios.length && !neutros.length && passadas.length)
    ? dia(Math.max(...passadas)) : null;

  if (!fins.length && !inicios.length && !neutros.length) return { ...vazio, encerradaEm };


  const baseInicio = inicios.length ? inicios : neutros;
  const inicio = baseInicio.length ? dia(Math.min(...baseInicio)) : null;
  let fim = fins.length ? iso(Math.max(...fins))
    // sem rótulo explícito, DUAS ou mais datas = 1ª e 2ª praça: a última é o prazo.
    : (neutros.length >= 2 ? iso(Math.max(...neutros)) : null);
  // Fim igual ao início não acrescenta nada (e viraria ruído na tela).
  if (fim && inicio && fim.slice(0, 10) === inicio) fim = null;
  // …MAS anular aqui não pode APAGAR uma 2ª praça que a página publica (23/08, WEBLEILOES).
  // A página traz um contador "Encerra em 31/08" (vira FIM) junto de "1º Leilão … 31/08" e
  // "2º Leilão … 23/09" (viram NEUTROS, sem rótulo de praça). O FIM do contador é o MESMO dia
  // do início, colapsava para null pela regra acima, e o prazo REAL — 23/09, a 2ª praça — se
  // perdia: o lote ficava sem prazo nenhum. Quando isso acontece, vale a regra que a própria
  // função já documenta para duas datas sem rótulo: a mais TARDE é o prazo.
  if (!fim && inicio && neutros.length) {
    const maiorNeutro = Math.max(...neutros);
    if (dia(maiorNeutro) > inicio) fim = iso(maiorNeutro);
  }
  // LEILÃO NÃO ENCERRA ANTES DE COMEÇAR. A classificação vive de uma janela de 90 caracteres
  // antes da data, e quando as datas ficam muito próximas no texto essa janela pode alcançar a
  // palavra-âncora da data VIZINHA — aí a 1ª praça cai no balde "fim" e a 2ª no "início", e sai
  // um par invertido (visto ao montar o teste desta mudança). Par incoerente na tela é pior que
  // dado faltando: o cliente leria "leilão 23/09, prazo 31/08". Ordenar é o que o texto de fato
  // sustenta — a data mais cedo abre, a mais tarde encerra.
  if (fim && inicio && fim.slice(0, 10) < inicio) {
    const todas = [...fins, ...inicios, ...neutros];
    const abre = dia(Math.min(...todas));
    const encerra = iso(Math.max(...todas));
    // `encerramento`/`praca2` saem NULOS aqui de propósito: chegar neste ramo é a prova de
    // que a janela de 90 caracteres cruzou os rótulos. Alimentar as colunas de praça a partir
    // de uma classificação que já sabemos errada seria gravar dado ruim numa coluna nova —
    // pior que deixá-la vazia, porque ninguém desconfia de coluna preenchida.
    return { inicio: abre, fim: encerra.slice(0, 10) > abre ? encerra : null,
             encerradaEm: null, encerramento: null, praca2: null };
  }
  // ENCERRAMENTO só quando o texto DIZ que é encerramento — nunca deduzido de posição.
  const encerramento = encerramentos.length ? iso(Math.max(...encerramentos)) : null;
  // INÍCIO da 2ª praça: rótulo explícito, ou a regra que esta função já documenta para duas
  // datas sem rótulo (a mais tarde é a 2ª praça). É o que `data_leilao_2` sempre recebeu.
  const praca2 = praca2s.length ? iso(Math.max(...praca2s))
    : (neutros.length >= 2 ? iso(Math.max(...neutros)) : null);
  return { inicio, fim, encerradaEm: null, encerramento, praca2 };
}

// Compatibilidade: quem só quer "a data do lote" continua chamando isto. Devolve o INÍCIO —
// o campo `data_leilao` sempre significou isso. O prazo real vai em `data_leilao_2`.
export function extrairDataLeilao(html) {
  return extrairDatasLeilao(html).inicio;
}

// Extrai o VALOR DE AVALIAÇÃO da página do lote (leiloeiros mostram "Valor de
// avaliação"/"Valor Avaliado"/"Avaliação: R$ ..."). Muitos leiloeiros não trazem a
// avaliação na listagem em massa (ou mandam sentinela), então buscamos on-demand.
export function extrairAvaliacao(html) {
  if (!html) return null;
  // Decodifica antes de procurar o rotulo (18/08): `Avalia&ccedil;&atilde;o` nao casa com
  // /avalia[cç][aã]o/, e o resultado nao e erro — e avaliacao ausente com cara de "o leiloeiro
  // nao informou". Esta funcao atende TODAS as fontes no enriquecimento sob demanda.
  const txt = decodificarEntidades(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ');
  const re = /avalia[cç][aã]?[o]?\w*[^R$\d]{0,18}R?\$?\s*(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2})/gi;
  let m;
  while ((m = re.exec(txt))) {
    const v = parseFloat(m[1].replace(/\./g, '').replace(',', '.'));
    if (v && v >= 1000 && v < 100000000) return v; // 1º valor plausível ancorado em "avaliação"
  }
  return null;
}

// Lê cartório/ofício/comarca do CABEÇALHO da matrícula (PDF de texto). GRÁTIS:
// download DIRETO apenas (nunca Bright Data — matrícula bloqueada por 403 fica
// para o laudo documental, que já usa o proxy pago sob demanda). Devolve os
// campos extraídos ou null. Só tenta quando a URL é um .pdf.
async function lerCartorioMatricula(url) {
  if (!hostExternoSeguro(url) || !/\.pdf(\?|#|$)/i.test(url)) return null;
  try {
    const r = await fetchExternoSeguro(url, { headers: { 'User-Agent': UA, Accept: 'application/pdf,*/*' }, signal: AbortSignal.timeout(9000) });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 12_000_000 || buf.slice(0, 5).toString('latin1') !== '%PDF-') return null;
    const PDFParse = await carregarPDFParse();
    const parser = new PDFParse({ data: buf });
    const res = await parser.getText();
    await parser.destroy();
    return extrairRegistroMatricula(res?.text || '');
  } catch { return null; }
}

export default async function handler(req, res) {
  const user = await getUser(req);
  if (!user) { res.status(401).json({ error: 'Não autenticado' }); return; }
  if (!SUPABASE_URL || !SERVICE_KEY) { res.status(500).json({ error: 'Supabase não configurado' }); return; }

  const params = new URL(req.url, 'http://localhost').searchParams;
  const id = params.get('imovel_id');
  // #264 (bug bounty 21/10): a resposta vem da TABELA (service key) — links do site do leiloeiro só para quem
  // pode vê-lo. E `forcar` pula o throttle de 12 h e gasta Bright Data: só equipe.
  const role = await getUserRoleById(user.id).catch(() => null);
  const verLeiloeiro = podeVerLeiloeiro(role);
  const forcar = params.get('forcar') === '1' && ROLES_EQUIPE.includes(role);
  // #265: a foto (CDN do leiloeiro) e o texto completo (traz nome/site dele) também ficam de fora — a tela do
  // explorador mantém o que a view mascarada já entregou.
  const semLeiloeiro = (o) => (verLeiloeiro ? o : { ...o, anexos: undefined, matricula: undefined, edital: undefined, regras: undefined, foto: undefined, descricao: undefined });
  if (!id) { res.status(400).json({ error: 'imovel_id obrigatório' }); return; }

  const [im] = await (await sb(`imoveis_leilao?id=eq.${encodeURIComponent(id)}&select=id,fonte,modalidade,data_leilao,data_leilao_2,url_lote,link_edital,link_matricula,link_regras_venda,link_foto,anexos,enriquecido_em,ficha_cef,matricula_scan_em,titulo,descricao,area_m2,valor_avaliacao,valor_minimo&limit=1`)).json();
  if (!im) { res.status(404).json({ error: 'Imóvel não encontrado' }); return; }

  // CEF: os LINKS de documento são determinísticos (não precisa vasculhar), MAS a
  // DATA do leilão/licitação fica na PÁGINA do imóvel (não vem no CSV em massa).
  // Busca a data on-demand p/ o cliente se planejar. Venda direta/venda online são
  // contínuas (sem edital de leilão — mesmo documento padrão da Caixa para as duas).
  // Throttle de 12h e nunca sobrescreve data já existente.
  if (im.fonte === 'CEF' || im.fonte === 'caixa') {
    const ehVendaDireta = /venda[_ ]?(direta|online)/i.test(im.modalidade || '');
    const recente = im.enriquecido_em && (Date.now() - new Date(im.enriquecido_em).getTime() < 12 * 3600 * 1000);
    if (ehVendaDireta || im.data_leilao || (recente && !forcar)) {
      res.status(200).json({ ok: true, pulado: ehVendaDireta ? 'cef_venda_direta' : im.data_leilao ? 'cef_tem_data' : 'cef_recente', alterado: false }); return;
    }
    const { html } = await fetchLote(im.url_lote || '', { proposito: 'geral_cliente' });
    const datasCef = html ? extrairDatasLeilao(html)
      : { inicio: null, fim: null, encerradaEm: null, encerramento: null, praca2: null };
    const { inicio: data, fim } = datasCef;
    const patch = { enriquecido_em: new Date().toISOString() };
    if (data) patch.data_leilao = data;
    // 2ª praça da Caixa e encerramento de praça, cada um na SUA coluna (ver roteiarDatasPraca).
    Object.assign(patch, roteiarDatasPraca(datasCef, im));
    await sb(`imoveis_leilao?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch) }).catch(() => {});
    // Relata o que foi de fato GRAVADO, não o que se supôs: desde o roteamento por praça,
    // um encerramento vai para `praca2_fim` e anunciar `data_leilao_2` seria descrever uma
    // escrita que não houve — o instrumento medindo uma coisa e reportando outra (forma 10).
    const mudou = Object.keys(patch).filter(k => k !== 'enriquecido_em');
    res.status(200).json({ ok: mudou.length > 0, pulado: 'cef', alterado: mudou.length > 0,
      data_leilao: patch.data_leilao || null, data_leilao_2: patch.data_leilao_2 || null,
      praca1_fim: patch.praca1_fim || null, praca2_fim: patch.praca2_fim || null }); return;
  }
  // Ficha (cartório/ofício/comarca) a partir da matrícula em PDF — GRÁTIS e só
  // uma vez por imóvel (marca matricula_scan_em, igual ao cron). Roda mesmo que o
  // resto já esteja completo, desde que falte o cartório e já exista o link.
  const temCartorio = !!(im.ficha_cef && typeof im.ficha_cef === 'object' && im.ficha_cef.cartorio);
  if (!im.matricula_scan_em && !temCartorio && /\.pdf(\?|#|$)/i.test(im.link_matricula || '')) {
    const reg = await lerCartorioMatricula(im.link_matricula);
    const p = { matricula_scan_em: new Date().toISOString() };
    if (reg) p.ficha_cef = { ...(im.ficha_cef && typeof im.ficha_cef === 'object' ? im.ficha_cef : {}), ...reg };
    await sb(`imoveis_leilao?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(p) }).catch(() => {});
    im.matricula_scan_em = p.matricula_scan_em;
    if (p.ficha_cef) im.ficha_cef = p.ficha_cef;
  }

  // Revisita se o imóvel AINDA não tem documentos. Antes, uma tentativa que falhava
  // (fonte bloqueava o fetch) marcava enriquecido_em e o imóvel ficava travado SEM
  // matrícula/edital/regras PARA SEMPRE. Agora: só pula de vez quando já achou algo;
  // se ainda não tem doc, tenta de novo após 12h (throttle p/ não martelar a fonte).
  const temDocs = !!(im.link_matricula || im.link_regras_venda || (Array.isArray(im.anexos) && im.anexos.length));
  const ehVendaDireta = /venda[_ ]?(direta|online)/i.test(im.modalidade || '');
  // Falta data quando não temos o início OU não temos o ENCERRAMENTO. O segundo caso era
  // invisível antes: o lote com data de início parecia "completo" e nunca era revisitado, então
  // o prazo real (que é o que decide o lance) nunca chegava a ser capturado.
  const precisaData = (!im.data_leilao || !im.data_leilao_2) && !ehVendaDireta;
  const enriqRecente = im.enriquecido_em && (Date.now() - new Date(im.enriquecido_em).getTime() < 12 * 3600 * 1000);
  // Enfileira a captura por navegador SEMPRE que ABREM um lote de leiloeiro sem
  // documento REAL (PDF) — inclusive quando o scrape de HTML é pulado pelo throttle
  // de 12h (era o buraco: um lote que falhou o scrape ficava travado sem captura).
  // On-demand por interesse: só o que alguém abre entra na fila. Idempotente.
  const temDocRealAgora = /\.pdf(\?|#|$)/i.test(im.link_matricula || '')
    || /\.pdf(\?|#|$)/i.test(im.link_regras_venda || '')
    || (Array.isArray(im.anexos) && im.anexos.length > 0);
  const alvoLote = im.url_lote || im.link_edital;
  if (!temDocRealAgora && /^https?:\/\//.test(String(alvoLote || ''))) {
    try {
      await sb('documentos_fila?on_conflict=imovel_id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ imovel_id: String(id), status: 'pendente' }) });
    } catch { /* best-effort */ }
  }

  // "COMPLETO" PRECISA INCLUIR O QUE PASSAMOS A EXTRAIR (17/08). Até agora `ja_completo`
  // significava "tem documento e tem data" — a definição foi escrita quando esta função só
  // buscava isso. Ao passar a extrair METRAGEM e DESCRIÇÃO, um lote com edital e data era
  // declarado completo e PULADO, com `area_m2 = 0` — ou seja, a correção nunca rodaria
  // exatamente onde é necessária. É o mesmo defeito que esta sessão vem catalogando: um teste
  // de completude que não foi atualizado junto com o que se considera completo.
  // Medido na BIASI: 472 lotes ativos, TODOS sem área, 49 já com `enriquecido_em`.
  const descEcoDoTitulo = (() => {
    const d = String(im.descricao || '').trim();
    const t = String(im.titulo || '').trim();
    return !d || (t && d.replace(t, '').replace(/[\s—·|-]+/g, '').length < 40);
  })();
  // ÁREA IMPOSSÍVEL PARA O VALOR (25/10): R$/m² abaixo de R$ 0,05 não existe nem em terra nua — é área de
  // OUTRA coisa gravada no lote (LJUD Feira de Santana: 1.850 ha de uma notícia da página, R$ 357 mil). Tratada
  // como ausente: a releitura abaixo corrige, e só grava se achar uma área de verdade (o trigger impede zerar).
  const valorRef = Number(im.valor_avaliacao) || Number(im.valor_minimo) || 0;
  const areaImpossivel = Number(im.area_m2) > 0 && valorRef > 0 && valorRef / Number(im.area_m2) < 0.05;
  const precisaTexto = !(Number(im.area_m2) > 0) || areaImpossivel || descEcoDoTitulo;

  // Pula só quando já tem tudo (docs E data E texto) ou tentou há pouco (throttle de 12h).
  // O throttle de 12h continua valendo por cima: ele existe para não martelar a fonte, e essa
  // razão não muda por termos mais campos a preencher.
  if (!forcar && ((temDocs && !precisaData && !precisaTexto) || enriqRecente)) {
    res.status(200).json(semLeiloeiro({ ok: true, pulado: (temDocs && !precisaData) ? 'ja_completo' : 'tentado_recente', alterado: false, anexos: im.anexos || [] })); return;
  }

  const alvo = im.url_lote || im.link_edital;
  if (!alvo || !/^https?:\/\//.test(alvo)) {
    res.status(200).json({ ok: true, pulado: 'sem_url', alterado: false }); return;
  }

  const { html, finalUrl, via } = await fetchLote(alvo, { proposito: 'geral_cliente' });
  if (!html) {
    // Marca a tentativa para não martelar a fonte a cada abertura.
    await sb(`imoveis_leilao?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ enriquecido_em: new Date().toISOString() }) }).catch(() => {});
    res.status(200).json({ ok: false, via, alterado: false, motivo: 'sem_conteudo' }); return;
  }

  const achado = vasculharDocumentos(html, finalUrl, im.link_foto);

  // Monta o patch: só preenche o que faltava (não sobrescreve dado já bom).
  const patch = { enriquecido_em: new Date().toISOString() };
  // Anexos: UNIÃO por chave canônica com os já gravados — a substituição cega
  // apagava docs de pipelines dedicados (matrícula GL, edital login-gated) que o
  // scan deste momento não enxerga. Achado do dia primeiro (assinatura mais nova).
  if (achado.anexos.length) {
    const atuais = Array.isArray(im.anexos) ? im.anexos : [];
    const kDe = (a) => chaveDocCanonica(a?.url) || a?.url || null;
    const vistos = new Set(achado.anexos.map(kDe).filter(Boolean));
    const merge = [...achado.anexos];
    // ...MAS a união não pode RESSUSCITAR lixo (achado do dono, 10/09). O merge preservava
    // TUDO o que já estava gravado, sem reexaminar — então um anexo que entrou por um filtro
    // furado ficava lá para sempre, imune a qualquer conserto posterior: consertar o scan não
    // limpava nada, porque o scan novo era UNIDO ao lixo velho. Foi assim que o "Relatório de
    // Igualdade Salarial" e a descrição-virada-em-URL sobreviveram no lote 97989/210252, e que
    // 161 anexos-lixo em 67 lotes continuavam na ficha do cliente. Agora o que já estava
    // gravado passa pelo MESMO portão que o que chega agora: preservar dado bom, sim; preservar
    // dado que o filtro atual recusa, não. É o que faz a correção do filtro alcançar o passado.
    for (const a of atuais) {
      const k = kDe(a);
      if (!k || vistos.has(k)) continue;
      if (!ehDocumento(a?.url, a?.nome || '', im.url_lote || '')) continue;
      vistos.add(k); merge.push(a);
    }
    patch.anexos = merge.slice(0, 25);
  }
  if (achado.matricula && !im.link_matricula) patch.link_matricula = achado.matricula;
  if (achado.edital && !im.link_edital) patch.link_edital = achado.edital;
  if (achado.regras && !im.link_regras_venda) patch.link_regras_venda = achado.regras;
  if (achado.foto && !im.link_foto) patch.link_foto = achado.foto;
  // PAR de datas do leiloeiro (mesma extração da CEF): início E encerramento. Cada um só é
  // gravado se ainda faltava — nunca sobrescreve dado bom já existente.
  const datas = precisaData ? extrairDatasLeilao(html) : { inicio: null, fim: null, encerradaEm: null };
  if (datas.inicio && !im.data_leilao) patch.data_leilao = datas.inicio;
  Object.assign(patch, roteiarDatasPraca(datas, im));
  // A página só tinha data JÁ PASSADA e o lote não tinha data nenhuma: é um leilão que já
  // aconteceu. Registrar isso é o que faz o gate de leilão encerrado enxergar o lote — sem
  // registrar, ele ficava eternamente "sem data" e continuava oferecendo relatório.
  if (datas.encerradaEm && !im.data_leilao && !im.data_leilao_2) patch.data_leilao = datas.encerradaEm;

  // ─── METRAGEM E DESCRIÇÃO (17/08) ────────────────────────────────────────────────────────
  // Esta função já está com o HTML da página do lote em mãos — e até hoje extraía dela
  // documentos, foto, datas e avaliação, mas NÃO a metragem nem a descrição. Isso deixava
  // 2.227 lotes ativos sem área (495 sem nem matrícula de onde tirá-la) enquanto a informação
  // estava na página que acabamos de baixar.
  //
  // É o melhor lugar possível para a correção: custo ZERO de requisição (o download já
  // aconteceu), roda SOB DEMANDA (quando o cliente abre a ficha) e serve TODA fonte de uma vez
  // — inclusive a BIASI, cujo coletor lê só os cards da listagem e por isso grava `area_m2: 0`
  // e `descricao: title` fixos no código, em 100% dos 472 lotes.
  //
  // Só preenche o que falta, como todo o resto deste patch: área só se não havia, e descrição
  // só quando a atual não passa de um eco do título (que é o estado de SUPERBID 1.492/1.494,
  // PESTANA 1.029/1.029, LJUD 981/981, BIASI 472/472). Dado bom nunca é sobrescrito.
  // 25/10: a PÁGINA INTEIRA só vale com os padrões ancorados (permitirSolta:false) — com o último recurso
  // solto, um bloco de notícias ("fazenda com 1.850 hectares") virou a área de um prédio em Feira de Santana.
  // O texto do PRÓPRIO lote (corpo recortado, ou a descrição gravada) pode usar todas as formas.
  if (!(Number(im.area_m2) > 0) || areaImpossivel) {
    const textoLote = extrairDescricaoDoCorpo(html) || String(im.descricao || '');
    const areaPag = extrairAreaM2(textoLote) || extrairAreaM2(String(html).replace(/<[^>]+>/g, ' '), { permitirSolta: false });
    if (areaPag > 0 && areaPag !== Number(im.area_m2)) patch.area_m2 = areaPag;
  }
  // Reusa `descEcoDoTitulo` calculado no teste de completude acima — a mesma regra em dois
  // lugares divergiria no primeiro ajuste, e aí o endpoint decidiria visitar a página por um
  // critério e gravar por outro.
  if (descEcoDoTitulo) {
    const descPag = extrairDescricaoDoCorpo(html);
    // 20/09 (pedido do dono: descrição completa, como o leiloeiro publica).
    if (descPag) patch.descricao = descPag.slice(0, 8000);
  }

  // ⚠️ `valor_avaliacao`/`valor_minimo` NÃO vinham no `select` (corrigido em 17/08, junto com
  // a inclusão de titulo/descricao/area_m2). O guard abaixo lia `undefined`, `avalAtual` dava
  // sempre 0 e a condição "quando não temos uma válida" nunca conferia nada — a avaliação da
  // página sobrescrevia a do banco em todo enriquecimento, inclusive por cima de valor bom.
  // Achado colateral: a coluna que o código lê tem de estar na projeção, e nada avisa quando
  // não está — `im.campo` ausente é `undefined`, que passa calado por qualquer `Number(...)`.
  // AVALIAÇÃO real da página do lote (quando não temos uma válida) — corrige o
  // "100% abaixo da avaliação" sem valor e recalcula o desconto. O trigger do banco
  // ainda valida (descarta sentinela). Vale p/ todos os leiloeiros.
  const avalAtual = Number(im.valor_avaliacao) || 0;
  const minAtual = Number(im.valor_minimo) || 0;
  if (avalAtual <= 0) {
    const aval = extrairAvaliacao(html);
    if (aval && aval > minAtual) {
      patch.valor_avaliacao = aval;
      if (minAtual > 0) patch.desconto_percentual = Math.round((1 - minAtual / aval) * 100);
    }
  }

  // Matrícula recém-descoberta (PDF) e ainda sem cartório → lê o cabeçalho grátis.
  const matriculaUrlFinal = patch.link_matricula || im.link_matricula;
  if (!im.matricula_scan_em && !temCartorio && /\.pdf(\?|#|$)/i.test(matriculaUrlFinal || '')) {
    const reg = await lerCartorioMatricula(matriculaUrlFinal);
    patch.matricula_scan_em = new Date().toISOString();
    if (reg) patch.ficha_cef = { ...(im.ficha_cef && typeof im.ficha_cef === 'object' ? im.ficha_cef : {}), ...reg };
  }

  const up = await sb(`imoveis_leilao?id=eq.${encodeURIComponent(id)}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch) });

  res.status(200).json(semLeiloeiro({
    ok: up.ok, via, alterado: up.ok,
    encontrados: achado.anexos.length,
    matricula: patch.link_matricula || im.link_matricula || null,
    edital: patch.link_edital || im.link_edital || null,
    regras: patch.link_regras_venda || im.link_regras_venda || null,
    foto: patch.link_foto || im.link_foto || null,
    data_leilao: patch.data_leilao || im.data_leilao || null,
    data_leilao_2: patch.data_leilao_2 || im.data_leilao_2 || null,
    // 07/10 (print do dono, LJUD 217021): o texto completo ERA gravado aqui, mas não voltava na
    // resposta — a ficha seguia mostrando o resumo até o cliente recarregar a página.
    descricao: up.ok && patch.descricao ? patch.descricao : null,
    area_m2: up.ok && patch.area_m2 ? patch.area_m2 : null,
    anexos: achado.anexos,
  }));
}
