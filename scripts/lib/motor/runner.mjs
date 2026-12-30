/**
 * MOTOR — RUNNER único (Passo 0). Extrai o laço comum que scraper-leilaopro.mjs e
 * scraper-emiliomatos.mjs traziam duplicado: enumerar catálogo → dedup por fonte_id →
 * buscar detalhe → parsear → filtrar (encerrado/qualidade) → DRY-RUN ou upsert → saúde +
 * conhecimento. NADA de comportamento muda: é o mesmo fluxo do scraper-leilaopro (a versão
 * mais completa, com `fonteVazia`), agora parametrizado por uma CONFIG de fonte.
 *
 * Uma fonte declara (config):
 *   chave        — proposito do Bright Data + rótulo de log (ex.: 'leilaopro')
 *   catalogo     — caminho da listagem por categoria (ex.: '/leilao/lotes/imoveis')
 *   paginaParam  — 'pagina' | 'page' (a querystring de paginação da plataforma)
 *   tenants[]    — { fonte, leiloeiro, base } (1+ leiloeiros na mesma plataforma)
 *   parse        — { extrairUrlsDeLote, idDaUrl, parseDetalhe, montarRow, checarQualidade } (parser puro)
 *   conhecimento — metadados p/ registrarConhecimento (plataforma, anti_bot, url_lote, scraper…)
 */
import { registrarConhecimento, qualidadeColeta } from '../conhecimento.mjs';
import { registrarSaude, contarForaDoAcervo } from '../../_saude-fonte.mjs';
import { criarMotorFetch } from './fetch-fonte.mjs';
import { criarMotorDom } from './fetch-dom.mjs';
import { criarMotorFirecrawl } from './fetch-firecrawl.mjs';
import { criarMotorApi } from './fetch-api.mjs';
import { inferirUF } from '../inferir-uf.mjs';
import { siteDeclaraVazio, MOTIVO_VAZIO_DECLARADO } from '../vazio-declarado.mjs';
import { naoEhImovel, anularFotoRepetida, fotoDoMeta } from '../dom-parse-util.mjs';
import { galeriaDoHtml, montarFotos, FONTES_PASTA_DA_CAPA } from '../galeria-veiculo.mjs';
import { patchDaApuracao } from '../../../api/_resultado-leilao.js';
import { sumidosLiberados } from '../sweep-trava.mjs';
import { protegerCorrecoes } from '../correcao-edital.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
// `chaveTenant` (29/08): tenants que COMPARTILHAM a mesma `fonte` precisam de id distinto,
// senão o lote 100 do leiloeiro A sobrescreve o lote 100 do leiloeiro B — em silêncio, porque
// upsert por `fonte_id` não reclama de colisão, só apaga. É o modelo que o SUPORTE já usa
// (`sl_<tenant>_<id>`); sem `chaveTenant` o formato antigo continua valendo, intacto.
const idFonte = (tenant, id) => (tenant.chaveTenant
  ? `${tenant.fonte.toLowerCase()}_${tenant.chaveTenant}_${id}`
  : `${tenant.fonte.toLowerCase()}_${id}`);

// Enumera as URLs de lote do catálogo (pagina até MAX_PAGES ou até uma página não trazer nada
// novo — LeilãoPro é página única; Superbid pagina de verdade). `fetchOk` distingue "a listagem
// respondeu (fonte pode estar vazia)" de "não consegui buscar" (challenge/teto).
// Prazo da releitura de um descarte TEMPORÁRIO (sem valor/data): a fonte publica o valor depois (ex.: Freitas mostra
// Lance Mínimo "-" até abrir os lances). Sem data de leilão: 10 dias. Com data: metade do caminho até ela, entre 1 e 10
// dias — assim a releitura sempre cai ANTES do leilão. Data ilegível conta como sem data.
export function diasReleituraTemporaria(dataLeilao, agora = Date.now()) {
  const t = dataLeilao ? new Date(dataLeilao).getTime() : NaN;
  if (!Number.isFinite(t)) return 10;
  const ate = (t - agora) / 864e5;
  return Math.min(10, Math.max(1, Math.floor(ate / 2)));
}

export async function enumerar(fetchFonte, tenant, cfg, { maxPages, debug, semBD }) {
  const urls = new Map();
  // DETALHE NO PRÓPRIO CATÁLOGO (05/10, NAKAKOGUE): quando a listagem já traz título, valores e edital
  // e a página do lote só se preenche por JS/sessão PHP, `parse.detalhesDoCatalogo(html, base)` devolve
  // Map url→det e o laço de coleta usa o det daqui, sem abrir o detalhe. Fonte sem o gancho: intacta.
  const detCatalogo = new Map();
  const eventosPaginas = new Map();
  let fetchOk = false, via = null, eventosCount = null, htmlPagina1 = null, htmlEvento1 = null, eventosDeclaramVazio = false;
  // `cortada` (22/10, #277): a lista só prova AUSÊNCIA se foi lida inteira — teto de páginas/eventos batido com
  // lote novo chegando, ou evento que não abriu, deixam lote do site fora da lista sem ele ter saído.
  let cortada = null, htmlAnterior = null;
  // Teto batido só é CORTE se a página tem link para a próxima ("?page=N+1"): fonte que lê 1 página por evento
  // (BASTON, ALBERTOMACEDO) ou cujo catálogo cabe no teto acusava "lista incompleta" toda rodada (23/10) e a
  // varredura nunca rodava. Paginação só por script não deixa link — aí vale o freio relativo da varredura.
  // PRÓXIMA PÁGINA POR CURSOR (23/12, MERCADOBOMVALOR): a lista é uma API que devolve o cursor da página seguinte, sem
  // número. `parse.proximaPagina(html, urlDoCatalogo)` devolve a URL da próxima ou null (acabou). Sem o gancho, nada muda.
  const proximaUrl = (html, cat) => cfg.parse.proximaPagina(html, `${tenant.base}${cat}`);
  const temProxima = (html, p) => cfg.parse.proximaPagina ? !!proximaUrl(html, '') : new RegExp(`[?&]${cfg.paginaParam || 'page'}=${p + 1}(?!\\d)`).test(String(html || '').replace(/&amp;/g, '&'));
  // CATÁLOGOS EXTRAS DO TENANT (16/11, EDUARDOVIVIAN): site que não usa a categoria padrão e espalha os imóveis em
  // categorias próprias (/leilao/lotes/apartamentos, /casas, /terrenos…). A padrão vinha vazia e a fonte coletava
  // 1 de 9 lotes há semanas. Cada extra é lido com a mesma paginação; tenant sem o campo: laço idêntico ao de antes.
  const catalogos = [tenant.catalogo ?? cfg.catalogo, ...(tenant.catalogosExtras || [])];
  for (const [ci, cat] of catalogos.entries()) {
  htmlAnterior = null;
  for (let p = 1; p <= maxPages; p++) {
    // Catálogo que já traz querystring (`/busca?tipo=Imoveis`, `/lotes/?&cate[]=111`) pagina com `&`: o `?` fixo gerava
    // `/busca?tipo=Imoveis?page=2` — o servidor lê tipo="Imoveis?page=2" e a página 2 nunca vinha (24/10, Suporte oferta).
    if (p > 1 && cfg.parse.proximaPagina && !temProxima(htmlAnterior)) break;
    const url = p > 1 && cfg.parse.proximaPagina ? proximaUrl(htmlAnterior, cat) : `${tenant.base}${cat}${p > 1 ? `${cat.includes('?') ? '&' : '?'}${cfg.paginaParam}=${p}` : ''}`; // tenant.catalogo: id de categoria varia por site (Viva, 10/10)
    const r = await fetchFonte(url, { semBD });
    // Página 1 recusada: guarda o `via` da FALHA (ex.: 'dom-403') para o motivo em fonte_saude.
    // Página SEGUINTE que não abre é lista cortada, não fim do catálogo (26/10): sem isto a varredura de sumidos
    // tratava os lotes das páginas não lidas como "saíram do site".
    // Só conta se a página anterior LINKAVA esta: o pedido de uma página além da última (404 em alguns sites) é o fim.
    if (!r.html) {
      if (p === 1 && ci > 0) cortada = `catálogo ${cat} não abriu`; // extra que falha: lista incompleta, não fonte fora
      else if (p === 1) via = r.via || null;
      else if (temProxima(htmlAnterior, p - 1)) cortada = `página ${p} do catálogo não abriu`;
      break;
    }
    htmlAnterior = r.html;
    fetchOk = true; via = via || r.via;
    if (p === 1 && ci === 0) htmlPagina1 = r.html;
    const antes = urls.size, antesEv = eventosPaginas.size;
    for (const [id, u] of cfg.parse.extrairUrlsDeLote(r.html, tenant.base)) urls.set(id, u);
    // `eventosEmTodasPaginas` (22/10, Baston): o catálogo PAGINADO lista leilões, não lotes — sem isto o
    // nível 2 só via os eventos da página 1 e a paginação parava nela (nenhum lote novo).
    if (cfg.eventosEmTodasPaginas && cfg.parse.extrairUrlsDeEvento) for (const [id, u] of cfg.parse.extrairUrlsDeEvento(r.html, tenant.base)) eventosPaginas.set(id, u);
    if (cfg.parse.detalhesDoCatalogo) for (const [u, det] of cfg.parse.detalhesDoCatalogo(r.html, tenant.base)) detCatalogo.set(u, det);
    if (debug) console.log(`   [${tenant.fonte}] pág ${p} (${r.via}): +${urls.size - antes} (total ${urls.size})`);
    // `continuarPaginando(html)` (23/12, LEILO): as primeiras páginas podem ser só do leilão que acabou de terminar — página
    // sem lote aproveitável não é o fim da lista. Sem o gancho, nada muda.
    if (urls.size === antes && eventosPaginas.size === antesEv && !cfg.parse.continuarPaginando?.(r.html)) break;
    if (p === maxPages && temProxima(r.html, p)) cortada = `catálogo no teto de ${maxPages} página(s)`;
    await sleep(400);
  }
  }
  // TOTAL DECLARADO PELO SITE (26/10, lição do FREITAS: rolagem infinita lida como uma página). Fonte que expõe o
  // contador ("Exibindo 1–12 de 26") declara `parse.totalDoCatalogo(html)`: enumerar menos que isso é lista cortada
  // — a varredura de sumidos não roda sobre ela. Sem o gancho, nada muda.
  if (fetchOk && cfg.parse.totalDoCatalogo && !cfg.parse.extrairUrlsDeEvento) {
    const total = cfg.parse.totalDoCatalogo(htmlPagina1);
    if (total != null) {
      console.log(`   [${tenant.fonte}] cobertura do catálogo: ${urls.size} de ${total} que o site declara`);
      if (urls.size < total && !cortada) cortada = `enumerou ${urls.size} de ${total} que o site declara`;
    }
  }

  // NÍVEL 2 (opcional — fontes em que o catálogo lista EVENTOS e o lote mora dentro, ex.:
  // nordeste: home → /leiloes/<evento> → lotes). `extrairUrlsDeEvento` devolve Map id→url de
  // evento; cada evento é buscado e passa pelo MESMO extrairUrlsDeLote. Falha de UM evento
  // não derruba a enumeração — mas zera o `fetchOk` só se NENHUMA página respondeu.
  //
  // REAPROVEITA `htmlPagina1` (10/09) — antes buscava a MESMA url (catálogo sem `page`) de novo
  // aqui. `fetchOk` só fica `true` dentro do laço acima, que sempre começa em p=1 com essa
  // URL idêntica — então, sempre que chegamos aqui, `htmlPagina1` já existe, e o 2º fetch era
  // sempre redundante. Redundante NÃO é neutro num motor `dom` (Puppeteer, ~3,5 s de espera por
  // página): é uma 2ª chance de a MESMA página falhar sozinha, sem o site ter mudado nada. Foi
  // investigando por que HASTA ficou 11+ dias com `eventosCount: null` (a mesma investigação que
  // criou esse campo) que a redundância apareceu — `fetchOk` provava que a página respondeu, e
  // mesmo assim o nível 2 saía sem número nenhum, porque só a 2ª busca (esta, agora removida)
  // podia falhar por conta própria.
  if (cfg.parse.extrairUrlsDeEvento && fetchOk) {
    const todosEventos = [...(cfg.eventosEmTodasPaginas ? eventosPaginas : cfg.parse.extrairUrlsDeEvento(htmlPagina1, tenant.base)).values()];
    // RODÍZIO (06/11): com mais eventos que o teto, o corte caía SEMPRE no mesmo ponto e os últimos eventos do site nunca
    // eram lidos (rodada de 05/11: HASTA 12 de 18, CENTRALSUL 25 de 30, SCHULMANN 8 de 9). Cada dia começa de um ponto
    // diferente — o custo por rodada é o mesmo e todo evento entra ao longo da semana. A lista segue marcada `cortada`,
    // então a varredura de sumidos continua não desligando ninguém por não ter sido lido hoje.
    const maxEv = cfg.maxEventos ?? 12;
    let eventos = todosEventos.slice(0, maxEv);
    if (todosEventos.length > maxEv) {
      const ini = (Math.floor(Date.now() / 864e5) * maxEv) % todosEventos.length;
      eventos = [...todosEventos.slice(ini), ...todosEventos.slice(0, ini)].slice(0, maxEv);
      cortada = `${eventos.length} de ${todosEventos.length} eventos (rodízio a partir do ${ini + 1}º)`;
    }
    eventosCount = eventos.length;
    if (debug) console.log(`   [${tenant.fonte}] nível 2: ${eventos.length} evento(s)`);
    // ⚠️ O EVENTO TAMBÉM PAGINA (29/08). Isto lia UMA página por evento — o que bastava para o
    // NORDESTE, cujo evento cabe numa página. A HASTA quebrou essa premissa: o leilão 557 tem
    // ~579 lotes a 30/pág, e uma página só traria 30 — **coleta parcial com cara de completa**,
    // que é justamente o desfecho que o `fonte_saude` acusaria como regressão sem haver
    // regressão nenhuma. Que a plataforma pagina por `page` não é palpite: o `url_lote` que já
    // temos no acervo é `/item/10729/detalhes?page=20`, ou seja, o link veio da página 20.
    // O laço para sozinho quando uma página não traz id novo — então, se algum evento ignorar
    // o parâmetro, ele degrada para o comportamento antigo (1 página) em vez de repetir à toa.
    const maxPagEvento = cfg.maxPagesEvento ?? cfg.maxPages ?? 3;
    // ZERO DECLARADO (29/09): a HASTA acusou `zerou` por 30 dias com o evento dizendo "NENHUM LOTE
    // ENCONTRADO NO MOMENTO" (conferido em recon_dump). Só vale se TODO evento abriu e TODO evento
    // afirma isso — evento que não abriu é "não consegui ver", nunca "o site disse que não tem".
    eventosDeclaramVazio = eventos.length > 0;
    for (const ev of eventos) {
      const antesEvento = urls.size;
      let declarado = null, htmlEvAnterior = null;   // `parse.totalDoEvento` (26/10): "80 lotes encontrados" — o que o evento diz ter
      for (let p = 1; p <= maxPagEvento; p++) {
        const sep = ev.includes('?') ? '&' : '?';
        const re = await fetchFonte(p > 1 ? `${ev}${sep}${cfg.paginaParam}=${p}` : ev, { semBD });
        if (!re.html) {
          if (p === 1) { eventosDeclaramVazio = false; cortada = 'evento não abriu'; } else if (temProxima(htmlEvAnterior, p - 1)) cortada = `página ${p} de evento não abriu`;
          break;
        }
        htmlEvAnterior = re.html;
        if (p === 1 && cfg.parse.totalDoEvento) declarado = cfg.parse.totalDoEvento(re.html);
        if (p === 1 && (cfg.parse.extrairUrlsDeLote(re.html, tenant.base).size || !siteDeclaraVazio(re.html))) eventosDeclaramVazio = false;
        if (!htmlEvento1) htmlEvento1 = { url: ev, html: re.html };
        const antes = urls.size;
        for (const [id, u] of cfg.parse.extrairUrlsDeLote(re.html, tenant.base)) urls.set(id, u);
        // 20/10 (LEJE): o evento de LOTE ÚNICO é a própria página do lote — o det sai daqui e o laço de coleta
        // não paga a mesma página de novo. Nenhuma outra fonte tem nível 2 + detalhesDoCatalogo juntos.
        if (cfg.parse.detalhesDoCatalogo) for (const [u, det] of cfg.parse.detalhesDoCatalogo(re.html, tenant.base)) detCatalogo.set(u, det);
        if (debug) console.log(`   [${tenant.fonte}] evento ${ev.slice(-40)} pág ${p}: +${urls.size - antes} (total ${urls.size})`);
        if (urls.size === antes) break;
        // `eventoInteiroPeloMotor` (09/11, MSIS): o motor já concatena TODAS as páginas do evento e prova a completude
        // por conta própria (lotes declarados × lidos); o link `pag=2` que sobra no HTML não é corte. Sem isto, 10
        // fontes MSIS saíam "lista incompleta" toda rodada e a varredura de lote que saiu do site nunca rodava.
        if (p === maxPagEvento && !cfg.eventoInteiroPeloMotor && temProxima(re.html, p)) cortada = `evento no teto de ${maxPagEvento} página(s)`;
        await sleep(400);
      }
      if (!debug) console.log(`   [${tenant.fonte}] evento ${ev.slice(-40)}: +${urls.size - antesEvento}${declarado != null ? ` de ${declarado} declarados` : ''}`);
      // Lote repetido entre eventos conta uma vez só: compara o que ESTE evento listou de novo com o que ele declara.
      if (declarado != null && urls.size - antesEvento < declarado && !cortada) cortada = `evento ${ev.slice(-40)}: ${urls.size - antesEvento} de ${declarado} declarados`;
      await sleep(400);
    }
  }
  // LOTE FORA DAS CATEGORIAS (24/12, LeilãoPro): `cfg.completarCatalogo` devolve os lotes que o site publica sem categoria.
  // Se ela falhar, a lista fica incompleta (a varredura de sumidos não roda), mas o que já foi lido vale. Sem o gancho, nada muda.
  if (fetchOk && cfg.completarCatalogo) {
    const { extras, falha } = await cfg.completarCatalogo(fetchFonte, tenant, urls, { lidas: catalogos });
    for (const [id, u] of extras) urls.set(id, u);
    if (extras.size) console.log(`   [${tenant.fonte}] ${extras.size} lote(s) sem categoria no site`);
    if (falha && !cortada) cortada = falha;
  }
  if (fetchOk && urls.size === 0) await amostrarVazio(tenant, cfg, htmlPagina1, htmlEvento1);
  const vazioDeclarado = fetchOk && urls.size === 0 && (eventosDeclaramVazio || (!eventosCount && siteDeclaraVazio(htmlPagina1)));
  return { urls: [...urls.values()], fetchOk, via, eventosCount, vazioDeclarado, detCatalogo, completa: fetchOk && !cortada, cortada };
}

// AMOSTRA DO VAZIO (27/09). "Respondeu 200 e enumerou 0" diz QUE o parser não achou lote, mas
// não O QUE a página trouxe — e sem isso o diagnóstico dependia de o dono copiar log do PC
// (HASTA ficou 28 dias assim). Grava o HTML (catálogo + 1º evento) em recon_dump, no máximo
// 1×/20 h por fonte. Falha aqui nunca derruba a coleta: é diagnóstico, não dado.
async function amostrarVazio(tenant, cfg, htmlPagina1, htmlEvento1) {
  const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL, SK = process.env.SUPABASE_SERVICE_KEY;
  if (!SB || !SK || !htmlPagina1) return;
  const h = { apikey: SK, Authorization: `Bearer ${SK}`, 'Content-Type': 'application/json' };
  const chave = `vazio:${tenant.fonte}`;
  try {
    const desde = new Date(Date.now() - 20 * 3600e3).toISOString();
    const ja = await fetch(`${SB}/rest/v1/recon_dump?origem=eq.motor-vazio&chave=eq.${encodeURIComponent(chave)}&criado_em=gte.${desde}&select=id&limit=1`, { headers: h });
    if (!ja.ok || (await ja.json()).length) return;
    const r = await fetch(`${SB}/rest/v1/recon_dump`, { method: 'POST', headers: { ...h, Prefer: 'return=minimal' },
      body: JSON.stringify({ origem: 'motor-vazio', chave, conteudo: {
        catalogo: `${tenant.base}${tenant.catalogo ?? cfg.catalogo}`, html: String(htmlPagina1).slice(0, 200000),
        evento: htmlEvento1 ? { url: htmlEvento1.url, html: String(htmlEvento1.html).slice(0, 200000) } : null } }) });
    console.log(`   [${tenant.fonte}] 0 lotes — amostra do HTML ${r.ok ? 'gravada em recon_dump (motor-vazio)' : `NÃO gravada (HTTP ${r.status})`}`);
  } catch (e) { console.log(`   [${tenant.fonte}] amostra do vazio falhou: ${String(e?.message || e).slice(0, 120)}`); }
}

// AMOSTRA DO ILEGÍVEL (15/11). "parser não leu a página" diz QUE o detalhe voltou null, não O QUE veio: o WRLEILOES
// ficou 13–15/11 com 12× isso e nenhum HTML para olhar (a fonte é React renderizado no Chromium do runner — o pg_net não
// reproduz). Mesmo desenho do vazio: 1 página por fonte a cada 20 h em recon_dump, nunca derruba a coleta.
async function amostrarIlegivel(tenant, url, html) {
  const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL, SK = process.env.SUPABASE_SERVICE_KEY;
  if (!SB || !SK || !html) return;
  const h = { apikey: SK, Authorization: `Bearer ${SK}`, 'Content-Type': 'application/json' };
  const chave = `ilegivel:${tenant.fonte}`;
  try {
    const desde = new Date(Date.now() - 20 * 3600e3).toISOString();
    const ja = await fetch(`${SB}/rest/v1/recon_dump?origem=eq.motor-ilegivel&chave=eq.${encodeURIComponent(chave)}&criado_em=gte.${desde}&select=id&limit=1`, { headers: h });
    if (!ja.ok || (await ja.json()).length) return;
    const r = await fetch(`${SB}/rest/v1/recon_dump`, { method: 'POST', headers: { ...h, Prefer: 'return=minimal' },
      body: JSON.stringify({ origem: 'motor-ilegivel', chave, conteudo: { url, html: String(html).slice(0, 200000) } }) });
    console.log(`   [${tenant.fonte}] detalhe ilegível — amostra ${r.ok ? 'gravada em recon_dump (motor-ilegivel)' : `NÃO gravada (HTTP ${r.status})`}`);
  } catch (e) { console.log(`   [${tenant.fonte}] amostra do ilegível falhou: ${String(e?.message || e).slice(0, 120)}`); }
}

// A RELEITURA GASTA A SOBRA DO ORÇAMENTO, E SÓ ELA (29/08).
// `alvo` era `novos.length ? novos : urls` — tudo-ou-nada. Com a fonte já coletada, um punhado
// de lotes novos consumia `novos.length` do teto e **o resto do teto era jogado fora**: medido
// na HASTA, 5 lotes tocados em 36 h contra 584 ativos, os outros 579 com `atualizado_em` de
// 25/08. O preço que o cliente vê não depende disso (as duas praças já estão gravadas e
// `valor_minimo_ref` é `least(...)`), mas o lote cujo preço ou data MUDA na fonte nunca se
// atualiza enquanto houver lote novo aparecendo.
//
// A releitura entra DEPOIS dos novos e só até `maxLotes` — o teto declarado não muda, o que
// muda é não desperdiçar a folga. Duas garantias de custo, nesta ordem:
//   1. novo vem primeiro, então uma recusa de orçamento custa releitura, nunca lote novo;
//   2. `pararReleitura` — a releitura é abortada no instante em que um detalhe volta `via: 'bd'`.
//      **Releitura nunca paga.** Lote novo pode pagar (vale o crédito); relê-lo não vale, ainda
//      mais com o teto semanal saturado. É decisão MEDIDA por fetch, não adivinhada por fonte:
//      se a fonte deixar de ser desafiada, a releitura volta sozinha.
// Ordem da fila: praça próxima primeiro (é onde o dado muda), depois o mais velho — assim o
// acervo cicla inteiro em tempo limitado em vez de reler sempre os mesmos.
const DIAS_IMINENTE = 21;

// SEM FOTO FURA A FILA, ATÉ UM TETO (14/09, achado do dono: imóvel real do GIORDANOLEILOES sem
// foto). Medido em produção: relendo AGORA os mesmos lotes que o banco tinha com `link_foto`
// nulo, quase todos vieram com foto — a extração (`fotoDeHtml`) não está quebrada, é falha
// TRANSITÓRIA de carregamento da página. O problema é a fila: um lote que falha em pegar a foto
// ainda tem `atualizado_em` avançado (a captura "funcionou", só a foto que não veio) — então ele
// parece recém-tocado e cai pro FIM da fila de releitura (que ordena do mais velho pro mais
// novo), perdendo pra registros realmente parados há mais tempo. Sem prioridade própria, um lote
// que falhou uma vez pode levar semanas pra ser tentado de novo — foi assim que GIORDANOLEILOES
// acumulou 47% sem foto.
// TETO, não prioridade absoluta: fontes que legitimamente NUNCA têm foto (editais em texto puro)
// ficariam para sempre no topo da fila, tomando toda a folga de releitura de fontes saudáveis a
// cada rodada — outro lote de meio caminho tentando forçar dado que nunca vai vir. Limitar a
// N por rodada garante que o backlog de falha transitória é corrigido em poucos ciclos, sem
// sequestrar o orçamento de quem só está velho.
const SEM_FOTO_TETO = 15;
// FOME FURA A FILA, ATÉ METADE DA RELEITURA (24/10, pendência #358). "Praça próxima primeiro" sem
// limite deixava a praça LONGE sem leitura NENHUMA enquanto houvesse mais iminentes que vagas: na
// JELEILOES, 47 iminentes contra ~40 vagas por rodada — os 106 lotes com praça a mais de 21 dias
// ficavam de fora todo dia (41785, aberto para lances, sem toque desde 17/10; 71 "fantasmas"). Lote
// sem leitura há `DIAS_FOME` ou mais entra na frente, do mais velho para o mais novo, até METADE do
// teto — a outra metade continua com a ordem de sempre (iminente primeiro). Abaixo do limiar de 4 dias
// do `acervo_lotes_fantasma()` de propósito: o lote é relido antes de virar suspeito.
const DIAS_FOME = 3;
// TRANSIÇÃO DE PRAÇA FURA A FILA, ATÉ METADE DA RELEITURA (17/11, pendência 505). `fonte_perfil_publicacao()` mostrou
// que a 2ª praça é previsível (CEF 6 dias em 100% dos lotes; judiciais ~20 dias) e é logo DEPOIS da 1ª praça que o dado
// muda: o lote é vendido (sai) ou passa a valer o lance da 2ª praça (preço cai). A ordem "praça próxima primeiro" usa a
// data FINAL e, dentro dela, o mais velho — o lote que acabou de passar pela 1ª praça esperava na fila com o resto.
// Lote cuja 1ª praça venceu há até `DIAS_TRANSICAO` e que não foi relido desde então vai para a frente, da praça mais
// antiga para a mais nova, até METADE do teto (mín. 1). Sem `data_leilao` no meta, nada muda.
const DIAS_TRANSICAO = 3;
const DIAS_REMARCADO = 5;
const REMARCADOS_TETO = 10;
// Fim do dia da praça em Brasília: "2026-11-18" → 2026-11-18T23:59:59-03:00 (a praça pode ser à noite).
const fimDaPraca = (d) => (/^\d{4}-\d{2}-\d{2}/.test(String(d || '')) ? Date.parse(`${String(d).slice(0, 10)}T23:59:59-03:00`) : null);
// Linhas por upsert: 100 × ~28 ms ≈ 3 s, longe do statement timeout mesmo com a base sob carga.
const UPSERT_FATIA = 100;

/**
 * PLANEJA O QUE O RUN VAI BUSCAR — puro, exportado, e é isto que os testes exercitam.
 * A conta de orçamento é a parte que erra em silêncio (um off-by-one aqui gasta crédito ou
 * deixa de reler para sempre), então ela sai do laço de I/O e vira função testável em seco.
 * Devolve `iReleitura` = o índice a partir do qual `alvo` deixa de ser lote novo.
 */
export function planejarAlvo({ urls, meta, chaveDe, maxLotes, maxRefresh, recusados = new Set(), agora = Date.now() }) {
  // `recusados` (#238, 20/10): lote lido e RECUSADO há pouco (encerrado/não-imóvel/descartado) nunca entra em
  // imoveis_leilao, então sem esta memória ele era "novo" para sempre e gastava leitura antes dos não lidos.
  // VOLTARAM (15/11, #428): lote desligado como `sumiu_da_fonte` que REAPARECE no catálogo. Antes ele não era "novo"
  // (está no banco) nem entrava na releitura (só relê ativo) — ficava desligado para sempre, com a praça correndo no
  // site. Agora entra junto com os novos (precisa de leitura inteira; a gravação o religa). Outros motivos
  // (não-imóvel, gêmeo, praça vencida, fração ideal) são decisão e continuam fora.
  // NA FRENTE DOS NOVOS (02/12, #534): entravam no FIM da fila e, com mais novos que o teto, nunca eram lidos. KLEILOES
  // (02/12): "novos 102 (10 voltaram) · processando 80" — os 10 lotes com a praça aberta no site ficavam desligados dia
  // após dia. São poucos (o que o sweep tirou por engano), já conhecidos e com praça marcada: vêm antes.
  const voltaram = urls.filter(u => { const m = meta.get(chaveDe(u)); return m && m.ativo === false && m.suprimido_motivo === 'sumiu_da_fonte'; });
  const novos = [...voltaram, ...urls.filter(u => !meta.has(chaveDe(u)) && !recusados.has(chaveDe(u)))];
  const limite = agora + DIAS_IMINENTE * 864e5;
  const porOrdemBase = urls
    .filter(u => meta.has(chaveDe(u)))
    .map((u) => {
      const m = meta.get(chaveDe(u));
      return { url: u, id: m.fonte_id, tocado: Date.parse(m.atualizado_em) || 0,
               fim: m.data_fim ? Date.parse(m.data_fim) : null, ativo: m.ativo !== false,
               temFoto: !!m.link_foto, praca1: fimDaPraca(m.data_leilao) };
    })
    .filter(c => c.ativo)              // lote já desativado não volta pela releitura
    .sort((a, b) => {
      // praça próxima primeiro (é onde o dado muda), depois o mais velho, e `id` só para
      // desempatar — sem ele a ordem varia entre runs e o acervo nunca cicla inteiro.
      const ia = a.fim && a.fim <= limite ? 0 : 1;
      const ib = b.fim && b.fim <= limite ? 0 : 1;
      if (ia !== ib) return ia - ib;
      return (a.tocado || 0) - (b.tocado || 0) || (a.id < b.id ? -1 : 1);
    });
  const usadosPorNovos = Math.min(novos.length, maxLotes);
  const folga = maxLotes - usadosPorNovos;
  const teto = maxRefresh === undefined ? folga : Math.max(0, Math.min(folga, maxRefresh));
  // Transição de praça (ver DIAS_TRANSICAO): 1ª praça vencida há pouco e lote não relido desde então.
  const desdeTransicao = agora - DIAS_TRANSICAO * 864e5;
  const transicao = porOrdemBase
    .filter(c => c.praca1 && c.praca1 <= agora && c.praca1 >= desdeTransicao && (c.tocado || 0) < c.praca1)
    .sort((a, b) => a.praca1 - b.praca1 || (a.id < b.id ? -1 : 1))
    .slice(0, teto > 0 ? Math.max(1, Math.floor(teto / 2)) : 0);
  const transicaoIds = new Set(transicao.map(c => c.id));
  // Extrai, respeitando a ordem acima, até SEM_FOTO_TETO lotes sem foto e recoloca na frente —
  // o resto da fila segue exatamente como já era (ver garantia de compatibilidade no teste).
  const semFotoBoost = porOrdemBase.filter(c => !c.temFoto && !transicaoIds.has(c.id)).slice(0, SEM_FOTO_TETO);
  const boostIds = new Set([...transicaoIds, ...semFotoBoost.map(c => c.id)]);
  // Famintos (ver DIAS_FOME): `floor(teto/2)` — com teto 1 a vaga única continua da praça iminente.
  const limiteFome = agora - DIAS_FOME * 864e5;
  const famintos = porOrdemBase.filter(c => !boostIds.has(c.id) && (c.tocado || 0) < limiteFome)
    .sort((a, b) => (a.tocado || 0) - (b.tocado || 0) || (a.id < b.id ? -1 : 1))
    .slice(0, Math.floor(teto / 2));
  for (const c of famintos) boostIds.add(c.id);
  const conhecidas = [...transicao, ...semFotoBoost, ...famintos, ...porOrdemBase.filter(c => !boostIds.has(c.id))];
  // REMARCADOS (24/12, MLLEILOES): lote desligado por praça vencida que o site CONTINUA listando pode ter ganhado data nova
  // (Nortelândia: 17/11 → 17/02/2027) e nunca era relido. Entra no fim da releitura (que nunca paga), no máximo
  // REMARCADOS_TETO por rodada e só depois de DIAS_REMARCADO sem leitura; o que segue vencido vai para a memória de recusa.
  const vencidos = urls.filter(u => { const m = meta.get(chaveDe(u)); return m && m.ativo === false && m.suprimido_motivo === 'praca_vencida'
      && !recusados.has(chaveDe(u)) && (Date.parse(m.atualizado_em) || 0) < agora - DIAS_REMARCADO * 864e5; })
    .sort((a, b) => (Date.parse(meta.get(chaveDe(a)).atualizado_em) || 0) - (Date.parse(meta.get(chaveDe(b)).atualizado_em) || 0) || (chaveDe(a) < chaveDe(b) ? -1 : 1));
  const vagas = Math.min(vencidos.length, REMARCADOS_TETO, Math.max(teto - conhecidas.length, Math.floor(teto / 4)));
  const remarcados = vencidos.slice(0, Math.max(0, vagas));
  const releitura = [...conhecidas.slice(0, teto - remarcados.length).map(c => c.url), ...remarcados];
  return {
    novos, releitura, voltaram, remarcados,
    alvo: [...novos.slice(0, maxLotes), ...releitura],
    iReleitura: usadosPorNovos,
  };
}

export async function coletarTenant(supabase, fetchFonte, tenant, cfg, { maxLotes, debug, semBD, dryrun = true }) {
  // TETO POR TENANT (29/11, #410): a plataforma tem um teto só (LeilãoPro: 3 páginas, 40 lotes, 1×/semana) e um
  // tenant que cresce fica para trás para sempre — TONIALLEIL passou de 13 para 412 lotes no catálogo e o acervo
  // ficou em 51. O tenant pode declarar `maxPages`/`maxLotes` próprios; sem declarar, nada muda.
  if (Number.isFinite(tenant.maxLotes)) maxLotes = Math.max(maxLotes, tenant.maxLotes);
  const maxPagesTenant = Number.isFinite(tenant.maxPages) ? Math.max(tenant.maxPages, cfg.maxPages || 0) : cfg.maxPages;
  const enumerado = await enumerar(fetchFonte, tenant, cfg, { maxPages: maxPagesTenant, debug, semBD });
  const { fetchOk, via, eventosCount, vazioDeclarado } = enumerado;
  // FILTRO OPCIONAL POR URL (30/09, NORDESTE): quando a URL já diz que o lote não é imóvel, ele sai
  // ANTES de gastar uma das `maxLotes` leituras de detalhe. Sem o gancho, nada muda.
  const urlsFiltradas = cfg.parse.urlCandidata ? enumerado.urls.filter(cfg.parse.urlCandidata) : enumerado.urls;
  // LOTE JÁ LIDO NA LISTAGEM PRIMEIRO (04/11, LEJE): o detalhe de evento de lote único sai de graça do catálogo
  // (`detCatalogo`), mas a fila seguia a ordem da home — os primeiros eram de eventos com vários lotes, que pagam
  // página. Ordem estável: só puxa os gratuitos para a frente, o resto fica como estava.
  const urls = enumerado.detCatalogo?.size
    ? [...urlsFiltradas.filter((u) => enumerado.detCatalogo.has(u)), ...urlsFiltradas.filter((u) => !enumerado.detCatalogo.has(u))]
    : urlsFiltradas;
  const foraPelaUrl = enumerado.urls.length - urls.length;
  console.log(`[${tenant.fonte}] enumerados ${enumerado.urls.length} lote(s)${via ? ` (via ${via})` : ''}${foraPelaUrl ? ` · ${foraPelaUrl} fora pela URL (não é imóvel) · ${urls.length} candidatos` : ''}`);
  const prontos = []; let encerrados = 0, sem = 0, reprov = 0, cotaNegada = 0, relidos = 0, naoImovel = 0;
  let orcamentoEsgotado = false;
  // Motivo de cada "sem detalhe" (23/10): o motor devolve o porquê no `via` e o runner o descartava —
  // LEILAOELETRONICO deu 118 de 118 sem detalhe duas vezes sem dizer se foi 403, timeout ou banco.
  const motivosSem = new Map();
  const contarSem = (m) => { const k = String(m || 'sem motivo').slice(0, 140); motivosSem.set(k, (motivosSem.get(k) || 0) + 1); };
  const naoImovelIds = [];
  const encerradosAtivos = [];   // fonte_id de lote ATIVO no banco que a releitura achou encerrado (#277)
  const situacaoAtivos = new Map();   // fonte_id → 'suspenso' | 'retirado', quando a página diz com todas as letras (14/12, 24/12)
  const metaAtivo = new Set();
  const recusas = [];   // #238: { fonte_id, motivo, dias } — gravadas no fim (fora do dry-run)
  let nRecusados = 0;   // listados e pulados pela memória de recusa — entram no porquê do zero
  let voltaramIds = new Set();   // #428: `sumiu_da_fonte` que reapareceu — religado pela gravação, motivo limpo depois
  if (urls.length) {
    const ids = urls.map(u => idFonte(tenant, cfg.parse.idDaUrl(u)));
    const meta = new Map();
    for (let i = 0; i < ids.length; i += 200) {
      // padrao-ok: leitura best-effort de dedup; erro → reprocessa lote conhecido (upsert idempotente), nunca corrompe. Mesmo padrão dos scrapers de origem.
      const { data } = await supabase.from('imoveis_leilao')
        .select('fonte_id,atualizado_em,data_fim,data_leilao,ativo,link_foto,suprimido_motivo').in('fonte_id', ids.slice(i, i + 200));
      for (const r of data || []) meta.set(r.fonte_id, r);
    }
    // Memória de recusa (#238). Falhar aqui só custa leitura repetida (o comportamento antigo), nunca dado
    // errado — então segue sem ela, mas deixa o motivo no log.
    const recusados = new Set();
    const semMeta = ids.filter(id => !meta.has(id) || meta.get(id).suprimido_motivo === 'praca_vencida');
    for (let i = 0; i < semMeta.length; i += 200) {
      const { data, error } = await supabase.from('coleta_lote_recusado')
        .select('fonte_id').in('fonte_id', semMeta.slice(i, i + 200)).gt('rever_apos', new Date().toISOString());
      if (error) { console.log(`⚠️ [${tenant.fonte}] memória de recusa ilegível — segue relendo os recusados: ${error.message}`); break; }
      for (const r of data || []) recusados.add(r.fonte_id);
    }
    nRecusados = [...recusados].filter(id => !meta.has(id)).length;
    // Fonte NUNCA coletada (nada no banco): `novos` são todas as urls e não há releitura —
    // o caminho antigo, intacto.
    const { novos, releitura, alvo, iReleitura, voltaram, remarcados } = planejarAlvo({
      urls, meta, chaveDe: u => idFonte(tenant, cfg.parse.idDaUrl(u)),
      maxLotes, maxRefresh: cfg.maxRefresh, recusados,
    });
    for (const [k, m] of meta) if (m.ativo !== false) metaAtivo.add(k);
    let pararReleitura = false;
    const remarcadosIds = new Set(remarcados.map(u => idFonte(tenant, cfg.parse.idDaUrl(u))));
    const hojeBr = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
    voltaramIds = new Set(voltaram.map(u => idFonte(tenant, cfg.parse.idDaUrl(u))));
    console.log(`[${tenant.fonte}] no banco ${meta.size} · novos ${novos.length}${voltaram.length ? ` (${voltaram.length} voltaram ao catálogo)` : ''} · releitura ${releitura.length}${recusados.size ? ` · ${recusados.size} recusado(s) recentemente, pulados` : ''} · processando ${alvo.length}`);
    const t0 = Date.now();
    let amostrouIlegivel = false;
    for (let i = 0; i < alvo.length; i++) {
      // SINAL DE VIDA (30/08). O laço não imprimia NADA por lote. Com 13 lotes isso durava um
      // minuto e ninguém notava; com 592 são ~50 min de tela imóvel — e tela imóvel é
      // indistinguível de travamento. Foi a primeira pergunta do dono na primeira rodada longa,
      // e ele estava certo em perguntar: o upsert só acontece DEPOIS do laço, então nem o banco
      // servia de sinal de vida. Um processo que trabalha em silêncio por uma hora não é
      // observável, e não observável é a mesma família de "falha que não sabe que falhou".
      if (i > 0 && i % 25 === 0) {
        const min = (Date.now() - t0) / 60000;
        const resta = Math.round((alvo.length - i) * (min / i));
        console.log(`   [${tenant.fonte}] ${i}/${alvo.length} · ${prontos.length} prontos · ${min.toFixed(1)} min · ~${resta} min restantes${i >= iReleitura ? ' · releitura' : ''}`);
      }
      if (pararReleitura && i >= iReleitura) break;
      const url = alvo[i];
      const detPronto = enumerado.detCatalogo?.get(url);
      // Orçamento já recusou um lote: o que exige página paga fica para a próxima rodada, mas o que veio
      // pronto da listagem continua sendo gravado (04/11 — antes o `break` jogava fora até o gratuito).
      if (orcamentoEsgotado && !detPronto) { cotaNegada++; continue; }
      const r = detPronto ? { html: null, via: 'catalogo' } : await fetchFonte(url, { semBD });
      // A releitura é um EXTRA que só existe enquanto for grátis: no primeiro detalhe que vier
      // pela via paga, para. Sem isto, a folga do orçamento viraria gasto de Bright Data em
      // lote que já temos — o oposto de "usar a sobra".
      // 07/11: comparava só `'bd'`, mas fetch-fonte devolve `'brightdata'` (e o Firecrawl também é pago) —
      // a regra "releitura nunca paga" nunca disparou, e a releitura gastava cota até o teto recusar.
      if (i >= iReleitura && ['bd', 'brightdata', 'firecrawl'].includes(r?.via)) {
        pararReleitura = true;
        console.log(`💰 [${tenant.fonte}] releitura caiu na via paga no ${i - iReleitura + 1}º lote — abortada (releitura nunca paga).`);
        break;
      }
      if (i >= iReleitura) relidos++;
      // O FREIO DE ORÇAMENTO NO MEIO DA COLETA (27/08). O fetch de cada fonte já devolve
      // `semCota: true` quando o teto recusa, e aqui isso era descartado no destructuring
      // `const { html } = …`: a página recusada por ORÇAMENTO virava um `sem++` igual ao de
      // um erro de rede, a coleta seguia e a saúde gravava `ok` com total parcial — o freio
      // de custo entregue como medição da fonte (forma #5), agora DENTRO de um run que deu
      // certo: a correção de 12/08 só cobria o tudo-ou-nada. Atinge qualquer fonte cujo
      // detalhe caia no caminho pago. Recusou uma, recusa as próximas: para aqui e conta o
      // que ficou por buscar — o número honesto não é "a fonte tem 9", é "vi 9 de 40".
      if (r?.semCota) {
        orcamentoEsgotado = true; cotaNegada++;
        const gratis = alvo.slice(i + 1).filter((u) => enumerado.detCatalogo?.has(u)).length;
        console.log(`💰 [${tenant.fonte}] teto de orçamento no lote ${i + 1}/${alvo.length} — os que pedem página ficam para a próxima rodada${gratis ? `; ${gratis} já lido(s) na listagem seguem` : ''}. NÃO é regressão da fonte.`);
        continue;
      }
      const html = r?.html;
      if (!html && !detPronto) {
        sem++; contarSem(r?.via);
        // LOTE QUE O FEED LISTA E O SITE RESPONDE 404 (06/11): a GF tinha 146 assim ("não encontrado", fora da home e da
        // busca — rascunho ou retirado) e o coletor reabria os 146 TODA rodada, ~7 min. Vai para a memória de recusa por
        // 3 dias (curto: se o leiloeiro publicar, volta logo) — e a fonte_captacao_lacuna() deixa de contá-los como perda.
        if (i < iReleitura && /^inexistente/.test(String(r?.via || ''))) recusas.push({ fonte_id: idFonte(tenant, cfg.parse.idDaUrl(url)), motivo: 'inexistente (404 no site)', dias: 3 });
        continue;
      }
      // `await` + `fetchFonte` (13/10): parser que precisa de uma 2ª página ou de um PDF (plataforma
      // Leiloar /externo/: valores só no edital) é assíncrono. Para os síncronos, nada muda.
      const det = detPronto || await cfg.parse.parseDetalhe(html, url, { fetchFonte, tenant });
      // Parser que devolve null = "não consegui ler esta página" (ex.: MGL sem render) — conta como
      // sem detalhe; antes disto o `det.encerrado` derrubava a coleta inteira.
      if (!det) { sem++; contarSem('parser não leu a página'); if (!amostrouIlegivel && html) { amostrouIlegivel = true; await amostrarIlegivel(tenant, url, html); } continue; }
      if (det.encerrado) {
        encerrados++;
        const fid = idFonte(tenant, cfg.parse.idDaUrl(url));
        if (i < iReleitura) recusas.push({ fonte_id: fid, motivo: 'encerrado', dias: 30 });
        else if (remarcadosIds.has(fid)) recusas.push({ fonte_id: fid, motivo: 'praça vencida, sem data nova', dias: 7 });
        // Lote ATIVO no acervo que a própria página diz encerrado (#277, 26/10): era só contado e seguia ativo — o
        // site ainda o lista, então o sweep de sumidos também não o tira (RAFAELLEILOEIRO: 5 de 6 ativos assim).
        else if (metaAtivo.has(fid)) { encerradosAtivos.push(fid); const sit = det.suspenso ? 'suspenso' : det.retirado ? 'retirado' : null; if (sit) situacaoAtivos.set(fid, sit); }
        continue;
      }
      const row = cfg.parse.montarRow(url, det, tenant);
      // Só volta quem tem data FUTURA na página: sem data, o que o tirou do ar continua valendo.
      if (remarcadosIds.has(row.fonte_id) && ![row.data_leilao, row.data_leilao_2].some(d => d && String(d).slice(0, 10) >= hojeBr)) {
        encerrados++; recusas.push({ fonte_id: row.fonte_id, motivo: 'praça vencida, sem data nova', dias: 7 }); continue;
      }
      // Sem foto no parser, a do meta da página (og:image filtrado) — #289. anularFotoRepetida, adiante, ainda derruba
      // o og:image de TEMPLATE (o mesmo em todo lote).
      if (html) {
        const meta = fotoDoMeta(html, url);
        if (!row.link_foto) row.link_foto = meta;
        // A 1ª <img> (fotoDeHtml) pode ser ilustração COMUM a vários lotes (ALFA "IMG_Ilustrativa"): o
        // anularFotoRepetida a derruba e o lote ficava sem foto com o og:image próprio na página. Guarda o meta
        // fora das chaves enumeráveis (não vai no upsert) para entrar no lugar da repetida, adiante.
        else if (meta && meta !== row.link_foto) Object.defineProperty(row, '_fotoMeta', { value: meta, enumerable: false });
      }
      // GALERIA (08/10): plataformas com a galeria na pasta exclusiva da capa (lib/galeria-veiculo.mjs).
      // Só grava quando achou mais de uma; o banco não deixa a galeria antiga virar nula (trg_imovel_fotos_nao_encolhem).
      if (html && FONTES_PASTA_DA_CAPA.has(row.fonte)) {
        const gal = montarFotos(row.link_foto, galeriaDoHtml(row.fonte, html, { capa: row.link_foto }));
        if (gal.length > 1) row.fotos = gal;
      }
      // Catálogo misto (25/09): veículo/máquina/trator não é imóvel — não entra em imoveis_leilao.
      // `det.naoImovel` (24/10): o parser sabe pela CATEGORIA da própria página (Degrau: "Diversos", "Veículos") o que o
      // texto não denuncia ("Estrutura para Geração de Energia Eólica" passava como imóvel).
      if (det.naoImovel || naoEhImovel(`${row.titulo || ''} ${row.descricao || ''}`, row.titulo)) { naoImovel++; naoImovelIds.push(row.fonte_id); if (i < iReleitura) recusas.push({ fonte_id: row.fonte_id, motivo: 'nao_imovel', dias: 30 }); continue; }
      const q = cfg.parse.checarQualidade(row, { estrito: false });
      if (q.descartar) {
        reprov++;
        // Motivo de cada descarte no log (18/10): o dry-run do EMILIOMATOS disse "15 descartados" e nada mais —
        // sem isto, saber o porquê custava outra rodada paga. Limitado para fonte grande não inundar o log.
        if (reprov <= 15) console.log(`   [${tenant.fonte}] descartado ${row.fonte_id}: ${q.motivo || (q.faltando || []).join(', ')}${q.faltando?.includes('valor') ? ` (aval ${row.valor_avaliacao} · mín ${row.valor_minimo} · ${String(row.titulo || '').slice(0, 50)})` : ''}`);
        // Descarte por DECISÃO DE NEGÓCIO (fração ideal / fora do acervo) é permanente: o lote já
        // gravado sai junto, como o não-imóvel. Sem valor/data pode ser temporário — fica.
        const permanente = q.faltando?.includes('fracao_ideal') || q.faltando?.includes('fora_do_acervo') || q.faltando?.includes('vaga_garagem');
        if (permanente) naoImovelIds.push(row.fonte_id);
        // Sem valor/data pode ser temporário (a fonte publica depois): volta à fila em 10 dias, não 30.
        // 05/12 (#410, FREITAS): lote "EM LOTEAMENTO" mostra Lance Mínimo "-" até a abertura dos lances (leilão 8225:
        // abre 09/12, encerra 14/12). Com 10 dias fixos a releitura caía em 15/12 — o valor saía no site e o lote
        // nunca entrava. Com data de leilão conhecida, relê na METADE do caminho até ela (1–10 dias).
        if (i < iReleitura) recusas.push({ fonte_id: row.fonte_id, motivo: `descartado: ${(q.motivo || (q.faltando || []).join(', ')).slice(0, 120)}`, dias: permanente ? 30 : diasReleituraTemporaria(row.data_leilao) });
        continue;
      }
      prontos.push(row);
      if (!detPronto) await sleep(350);
    }
  }
  // Enriquecimento pós-parse por fonte (03/10): dado que o HTML não traz e a fonte expõe por outra
  // via (ALBERTOMACEDO: cidade/UF só pela API PostgREST do próprio site). Falha NÃO derruba a coleta —
  // segue sem o enriquecimento, mas deixa o motivo no log (nunca catch mudo).
  if (cfg.enriquecerProntos && prontos.length) {
    try { const r = await cfg.enriquecerProntos(prontos, tenant); if (r) console.log(`[${tenant.fonte}] ${r}`); }
    catch (e) { console.log(`⚠️ [${tenant.fonte}] enriquecimento falhou — segue sem ele: ${String(e?.message || e).slice(0, 160)}`); }
  }
  // Cobertura de foto/descrição (10/09): visível em TODO run, dry-run incluso — sem isto, o
  // fix de `dom-parse-util.mjs` (fotoDeHtml/sintetizarDescricao) só seria confirmado lendo
  // `fonte_saude` depois de gravar. Mesmo princípio do "sinal de vida" já usado no laço acima.
  const comFoto = prontos.filter(r => r.link_foto).length;
  const comDesc = prontos.filter(r => r.descricao).length;
  const pct = (n) => prontos.length ? Math.round(100 * n / prontos.length) : 0;
  if (recusas.length && !dryrun) {
    const agora = Date.now();
    const linhas = [...new Map(recusas.map(r => [r.fonte_id, {
      fonte_id: r.fonte_id, fonte: tenant.fonte, motivo: r.motivo,
      visto_em: new Date(agora).toISOString(), rever_apos: new Date(agora + r.dias * 864e5).toISOString(),
    }])).values()];
    const { error: eRec } = await supabase.from('coleta_lote_recusado').upsert(linhas, { onConflict: 'fonte_id' });
    if (eRec) console.log(`⚠️ [${tenant.fonte}] não gravei a memória de ${linhas.length} recusa(s) — serão relidas na próxima rodada: ${eRec.message}`);
    else console.log(`[${tenant.fonte}] ${linhas.length} recusa(s) lembradas — fora da fila até o prazo (encerrado/não-imóvel 30 d, descarte 10–30 d).`);
  }
  console.log(`[${tenant.fonte}] ${prontos.length} prontos (${relidos} por releitura) · ${encerrados} encerrados · ${reprov} descartados · ${naoImovel} não-imóvel · ${sem} sem detalhe · ${cotaNegada} sem cota · foto ${pct(comFoto)}% · descrição ${pct(comDesc)}%`);
  if (motivosSem.size) console.log(`[${tenant.fonte}] motivos de "sem detalhe": ${[...motivosSem].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([m, n]) => `${n}× ${m}`).join(' | ')}`);
  // fonteVazia = respondeu mas 0 lotes (não é falha: o leiloeiro só não tem imóveis agora).
  // `fonteVazia`/`enumerados` medem o que o SITE listou, não o que sobrou do filtro por URL — senão
  // um acervo 100% não-imóvel viraria "site vazio" e calaria o alarme (forma 10).
  // `idsEnumerados` = TODOS os ids que o site listou (inclusive os fora pela URL): é a prova de presença que a
  // varredura de sumidos usa — e só quando `listaCompleta` (#277).
  const idsEnumerados = new Set(enumerado.urls.map(u => idFonte(tenant, cfg.parse.idDaUrl(u))));
  // O PORQUÊ DO ZERO vai para a saúde (26/10, #320). "sem nenhum lote pronto" era tudo o que a DESTAK dizia com 249 de
  // 250 páginas "sem detalhe" (banco em pausa) — o log explicava, o banco não. Gate que descarta tudo diz qual gate.
  const porqueZero = [
    sem ? `${sem} sem detalhe (${[...motivosSem].sort((a, b) => b[1] - a[1]).slice(0, 2).map(([m, n]) => `${n}× ${m}`).join(' | ')})` : '',
    reprov ? `${reprov} descartados na qualidade` : '', naoImovel ? `${naoImovel} não-imóvel` : '',
    encerrados ? `${encerrados} encerrados` : '', !urls.length && foraPelaUrl ? `${foraPelaUrl} fora pela URL (não é imóvel)` : '',
    // 29/10: 7 fontes (Pedro Castro, Karla Pepe, Casa Forte…) davam "nenhum lote lido" com o catálogo são — todos os
    // lotes listados estavam na memória de recusa (#238), a fila saía vazia e nenhum contador subia.
    nRecusados ? `${nRecusados} recusado(s) recentemente (memória #238), pulados` : '',
  ].filter(Boolean).join(' · ');
  // ZERO EXPLICADO (30/10): o catálogo abriu, listou lotes, nenhum detalhe falhou, nada foi cortado por
  // orçamento — e mesmo assim zero prontos, porque cada listado já tinha destino conhecido (recusado na
  // memória #238, encerrado, não-imóvel, barrado na qualidade ou fora pela URL). Isso é "nada novo a ler",
  // não falha: ~25 leiloeiros pequenos ficavam 'falhou' todo dia com o catálogo são (Karla Pepe, Casa
  // Forte…), o ruído que treina a ignorar o painel. Queda real continua pega: a saúde compara a LISTA
  // (enumerados) com a execução anterior e promove a 'degradado'.
  const zeroExplicado = fetchOk && enumerado.urls.length > 0 && !sem && !cotaNegada && !prontos.length;
  return { prontos, encerrados, fonteVazia: fetchOk && enumerado.urls.length === 0, vazioDeclarado, enumerados: enumerado.urls.length, candidatos: urls.length, cotaNegada, eventosCount, viaCatalogo: via, naoImovelIds, idsEnumerados, idsCandidatos: new Set(urls.map(u => idFonte(tenant, cfg.parse.idDaUrl(u)))), listaCompleta: enumerado.completa, listaCortada: enumerado.cortada, porqueZero, encerradosAtivos, situacaoAtivos, zeroExplicado, voltaramIds };
}

// Roda a coleta de uma fonte inteira (todos os tenants). opts:
//   supabase, maxLotes, maxPages, dryrun, debug, exitCodeSeFalha (emiliomatos exigia exit 1).
export async function rodarFonte(cfg, opts) {
  const { supabase, maxLotes = 40, dryrun = true, debug = false, exitCodeSeFalha = false, semBD = false } = opts;
  const rotulo = (cfg.chave || 'fonte').toUpperCase();
  // Eixo de FETCH da matriz: 'dom' renderiza num Chromium (SPA sem SSR); default é o motor
  // grátis→Bright Data. O contrato é o mesmo; o runner não distingue.
  // 'firecrawl' (10/10): sites que dão 403 ao runner e ao proxy ISP (Cloudflare) — fetch-firecrawl.mjs.
  // `cfg.criarMotor` (26/10, MSIS): fonte com transporte próprio (catálogo só por POST de formulário, com a via
  // banco `pagina_postar_form` quando o Cloudflare recusa o runner) — mesmo contrato { fetchFonte, estado }.
  const motor = typeof cfg.criarMotor === 'function' ? cfg.criarMotor(cfg)
    : cfg.fetch === 'dom' ? criarMotorDom(cfg.dom)
    : cfg.fetch === 'firecrawl' ? criarMotorFirecrawl(cfg.firecrawl)
    // 'api' (13/10): catálogo é API JSON com cabeçalho por tenant (plataforma Ares) — fetch-api.mjs.
    : cfg.fetch === 'api' ? criarMotorApi(cfg)
    : criarMotorFetch(cfg.chave, { curl: cfg.curl === true });
  const { fetchFonte, estado } = motor;
  cfg.maxPages = opts.maxPages ?? cfg.maxPages ?? 3;

  const tenants = opts.tenants || cfg.tenants;   // wrapper pode filtrar (ex.: LEILAOPRO_TENANTS)
  if (debug) { try { await debugRecon(fetchFonte, { ...cfg, tenants }); } finally { await motor.fechar?.(); } return; }
  try {
  console.log(`${rotulo} ${dryrun ? '(DRY-RUN — não grava)' : '(GRAVANDO)'} · tenants: ${tenants.map(t => t.fonte).join(',')} · max ${maxLotes}/tenant`);

  for (const tenant of tenants) {
    const { prontos, encerrados, fonteVazia, vazioDeclarado, enumerados, candidatos, cotaNegada, eventosCount, viaCatalogo, naoImovelIds = [], idsEnumerados, idsCandidatos, listaCompleta, listaCortada, porqueZero, encerradosAtivos = [], situacaoAtivos = new Map(), zeroExplicado, voltaramIds = new Set() } = await coletarTenant(supabase, fetchFonte, tenant, cfg, { maxLotes, debug, semBD, dryrun });

    if (!prontos.length) {
      // ⚠️ 29/08 — FONTE VAZIA PRECISA VIRAR LINHA, NÃO SILÊNCIO. Isto era um `continue` que
      // NÃO registrava nada, e o efeito foi medido no dia: a HASTA enumerou 0 lotes (tinha 579
      // em 25/08), imprimiu "sem alarme" e **não deixou registro nenhum em `fonte_saude`** — o
      // monitor não podia acusar regressão porque não havia medição, e a fonte só reapareceria
      // 108 h depois como `medicao_velha`. É a pergunta de revisão do CLAUDE.md em estado puro:
      // *este vazio é resposta, ou é falha que não sabe que falhou?*
      // Quem responde não é este `if` — é `registrarSaude`, comparando com a execução anterior:
      // sem histórico de acervo fica 'vazio' (leiloeiro pequeno entre leilões, sem ruído); com
      // acervo anterior vira 'degradado' com "queda vs anterior". O mesmo conserto que o
      // `fonte_regressao_suspeita` recebeu em 29/08: "não consegui verificar" é uma LINHA.
      if (fonteVazia) {
        // `eventosCount` (10/09) separa ONDE a enumeração ficou vazia, pra quem for investigar
        // depois não ter que adivinhar nem gastar um dispatch de debug só pra saber isso: fontes
        // NÍVEL 2 (HASTA/NORDESTE) podem estar vazias porque o CATÁLOGO não listou evento nenhum
        // (eventosCount=0 — provável mudança na home) ou porque listou eventos e nenhum deles
        // devolveu lote (eventosCount>0 — o problema está dentro do evento, não na home).
        const motivo = vazioDeclarado ? MOTIVO_VAZIO_DECLARADO
          : eventosCount != null
          ? `respondeu 200 e enumerou 0 lote(s) (${eventosCount} evento(s) no catálogo)`
          : 'respondeu 200 e enumerou 0 lote(s)';
        console.log(`[${tenant.fonte}] ${motivo} — ${dryrun ? 'DRY-RUN: medição NÃO gravada' : 'registrando a medição'}.`);
        // 30/10: DRY-RUN não grava saúde — como o ramo de sucesso, que sai antes do upsert. Um seco com
        // amostra de 3 lotes gravou "falhou" no GIORDANO com 94 enumerados; o agendado roda com gravar.
        if (!dryrun) await registrarSaude(supabase, tenant.fonte, [], cfg.chave, {
          ok: false, vazio: true, enumerados: 0,
          metricas: { n: 0, uf_pct: 0, valor_pct: 0, link_pct: 0, foto_pct: 0 },
          motivo,
        });
        // Catálogo vazio com a API respondendo: é justamente quando tudo encerrou — apurar mesmo assim.
        if (!dryrun) await apurarVencidos(supabase, fetchFonte, tenant, cfg);
        continue;
      }
      if (dryrun) console.log(`[${tenant.fonte}] DRY-RUN: saúde NÃO gravada (amostra de seco não é medição da fonte).`);
      else await registrarSaude(supabase, tenant.fonte, [], cfg.chave, {
        ok: false, semCota: estado.semCota || cotaNegada > 0, cotaNegada, enumerados,
        vazio: !!zeroExplicado && !estado.semCota,
        metricas: { n: 0, uf_pct: 0, valor_pct: 0, link_pct: 0, foto_pct: 0 },
        motivo: estado.semCota
          ? 'SEM COTA Bright Data — coleta não tentada (orçamento, não regressão da fonte)'
          // 24/09: LEJE e GLOBO gravavam "sem nenhum lote pronto" por dias com o log dizendo
          // `[dom] HTTP 403` — o site passou a recusar o IP do runner. O motivo genérico mandava
          // olhar o PARSER, que está intacto (forma nº 10: o registro mede uma coisa e nomeia
          // outra). Quando o CATÁLOGO foi recusado, o motivo diz isso.
          : /^dom-\d{3}$/.test(String(viaCatalogo || '')) || viaCatalogo === 'bloqueado'
            ? `catálogo recusado (${viaCatalogo === 'bloqueado' ? 'bloqueado também via Bright Data' : `HTTP ${String(viaCatalogo).slice(4)}`}) — acesso negado ao runner, não parser`
            // 06/11: catálogo com HTTP 4xx/5xx (MSIS 404 do Gabriel/Moniz, LBR 500) gravava "nenhum lote lido" — forma
            // nº 10, mandava olhar o parser. É o site/acesso.
            : String(viaCatalogo || '').startsWith('sem-bd') || String(viaCatalogo || '').startsWith('firecrawl-') || /HTTP \d{3}/.test(String(viaCatalogo || ''))
              // 21/10: `firecrawl-sem-chave` (runner sem FIRECRAWL_API_KEY) caía no genérico abaixo — o LEJE gravou
              // "sem nenhum lote pronto" 4×/dia por 9 dias apontando para o parser, que estava certo.
              ? `catálogo não abriu: ${viaCatalogo} — acesso do runner, não parser`
              : `${zeroExplicado ? 'nada novo a ler' : 'sem lote pronto'}: ${porqueZero || 'nenhum lote lido'}`.slice(0, 400),
      });
      await desligarEncerrados(supabase, tenant, encerradosAtivos, situacaoAtivos, dryrun);
      console.error(`[${tenant.fonte}] nada a gravar.${estado.semCota ? ' (sem cota Bright Data — orçamento, não regressão.)' : ''}`);
      // Zero EXPLICADO (tudo o que a lista trouxe já estava na memória de recusa: encerrado, não-imóvel…) é resposta, não
      // falha — 'vazio' na saúde. Até 06/11 ele também dava exit 1, e o agendado do scraper-dom terminava em failure TODO
      // dia desde 29/10 (CUSTODIO, PARQUEDOSLEILOES, VERONALEIL): o vermelho diário escondia falha nova de verdade.
      if (exitCodeSeFalha && !zeroExplicado) process.exitCode = 1;
      continue;
    }

    // 23/09: UF vazia some de /leiloes — recupera a UF perdida só com prova do IBGE (mesma
    // regra de salvarImoveis em scraper-puppeteer.mjs; ver lib/inferir-uf.mjs). Antes do
    // dry-run, para a amostra já mostrar o que será gravado.
    let ufRecuperadas = 0;
    for (const r of prontos) {
      if (/^[A-Za-z]{2}$/.test(String(r.estado || '').trim())) continue;
      const x = inferirUF(r);
      if (!x) continue;
      r.estado = x.uf;
      if (x.cidade && !String(r.cidade || '').trim()) r.cidade = x.cidade;
      ufRecuperadas++;
    }
    if (ufRecuperadas) console.log(`[${tenant.fonte}] UF recuperada em ${ufRecuperadas} lote(s) (texto/cidade conferidos no IBGE).`);
    let fotosGenericas = anularFotoRepetida(prontos);
    // Repetida derrubada → o og:image próprio do lote (#289); e outra passada, caso o meta também seja template.
    let trocadas = 0;
    for (const r of prontos) if (!r.link_foto && r._fotoMeta) { r.link_foto = r._fotoMeta; trocadas++; }
    if (trocadas) { console.log(`[${tenant.fonte}] ${trocadas} foto(s) repetida(s) trocada(s) pelo og:image do próprio lote.`); fotosGenericas += anularFotoRepetida(prontos); }
    if (fotosGenericas) console.log(`[${tenant.fonte}] ${fotosGenericas} lote(s) com a MESMA foto de outros 2+ lotes — imagem genérica, não gravada como foto.`);

    if (dryrun) {
      console.log(`[${tenant.fonte}] DRY-RUN amostra:`);
      console.log(JSON.stringify(prontos.slice(0, 3).map(r => ({ fonte_id: r.fonte_id, titulo: (r.titulo || '').slice(0, 50), cidade: r.cidade, estado: r.estado, aval: r.valor_avaliacao, min: r.valor_minimo, desc: r.desconto_percentual, area: r.area_m2 })), null, 2));
      await desligarEncerrados(supabase, tenant, encerradosAtivos, situacaoAtivos, true);
      continue;
    }

    // Lote JÁ GRAVADO que agora se revela veículo/máquina (título passou a ser lido): pular não
    // basta — ele ficaria ativo para sempre com o título antigo. Sai com motivo (o gatilho de
    // gemeos_hasta_cef.sql segura a ressurreição de linha com suprimido_motivo). `.select()`
    // prova quantas saíram (forma nº 3).
    if (naoImovelIds.length) {
      const { data: saiu, error: eNi } = await supabase.from('imoveis_leilao')
        .update({ ativo: false, suprimido_motivo: 'nao_imovel' }).in('fonte_id', naoImovelIds).eq('ativo', true).select('id');
      if (eNi) console.error(`[${tenant.fonte}] não consegui retirar os não-imóveis:`, eNi.message);
      else if (saiu?.length) console.log(`🚗 [${tenant.fonte}] ${saiu.length} lote(s) que eram veículo/máquina retirados do acervo de imóveis.`);
    }
    // 30/12: 2ª praça conferida no edital não é apagada pela coleta que só enxerga a praça corrente (ver lib/correcao-edital.mjs).
    const { protegidos } = await protegerCorrecoes(supabase, prontos);
    if (protegidos) console.log(`[${tenant.fonte}] ${protegidos} lote(s) com a correção do edital mantida.`);
    // UPSERT POR FORMATO DE LINHA (13/10). Em lote, o supabase-js manda a UNIÃO das chaves e completa
    // com NULL a que falta numa linha (`defaultToNull`): parser que só põe `fotos`/`latitude` quando
    // tem apagava, todo dia, a galeria e a coordenada já geocodificada das linhas sem elas. Agrupar
    // pelas chaves faz cada linha mandar só o que trouxe.
    const grupos = new Map();
    for (const r of prontos) { const k = Object.keys(r).sort().join(','); if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(r); }
    // EM FATIAS (23/10, #280): 488 linhas num upsert só × ~28 ms de gatilho por linha (35 BEFORE em
    // imoveis_leilao) estourou o statement timeout e a HASTA perdeu 62 min de leitura no último passo.
    let error = null;
    for (const g of grupos.values()) {
      for (let i = 0; i < g.length && !error; i += UPSERT_FATIA) {
        ({ error } = await supabase.from('imoveis_leilao').upsert(g.slice(i, i + UPSERT_FATIA), { onConflict: 'fonte_id', ignoreDuplicates: false }));
      }
      if (error) break;
    }
    if (error) { console.error(`[${tenant.fonte}] erro ao gravar:`, error.message); process.exitCode = 1; continue; }
    console.log(`✅ [${tenant.fonte}] ${prontos.length} imóveis gravados/atualizados.`);
    // #428: o upsert religou (`ativo: true`) o que voltou ao catálogo; o motivo velho sai só de quem ficou ativo de
    // fato (gatilho de fração/não-imóvel/praça vencida pode tê-lo segurado — aí o motivo é o dele, não este).
    // 19/12 (#688): vale também para praca_vencida e leilao_suspenso — o leiloeiro reabre/republica a praça, o upsert
    // religa e o motivo de SAÍDA ficava gravado num lote ativo (76 assim em 19/12). Só limpa quem ficou ativo de fato.
    const MOTIVOS_DE_SAIDA = ['sumiu_da_fonte', 'praca_vencida', 'leilao_suspenso'];
    const religar = prontos.map(r => r.fonte_id);
    for (let i = 0; i < religar.length; i += 200) {
      const { data: rel, error: eRel } = await supabase.from('imoveis_leilao').update({ suprimido_motivo: null })
        .in('fonte_id', religar.slice(i, i + 200)).eq('ativo', true).in('suprimido_motivo', MOTIVOS_DE_SAIDA).select('id');
      if (eRel) { console.error(`[${tenant.fonte}] religados sem limpar o motivo:`, eRel.message); break; }
      if (rel.length) console.log(`♻️ [${tenant.fonte}] ${rel.length} lote(s) que tinham saído (sumiu/praça vencida/suspenso) voltaram ao acervo.`);
    }
    // 24/12: lote sinalizado (retirado/suspenso) que o site voltou a oferecer perde a marca.
    for (let i = 0; i < religar.length; i += 200) {
      const { data: rea, error: eRea } = await supabase.from('imoveis_leilao').update({ situacao_site: null })
        .in('fonte_id', religar.slice(i, i + 200)).not('situacao_site', 'is', null).select('id');
      if (eRea) { console.error(`[${tenant.fonte}] marca de retirado/suspenso não saiu:`, eRea.message); break; }
      if (rea.length) console.log(`♻️ [${tenant.fonte}] ${rea.length} lote(s) retirados/suspensos voltaram a ser oferecidos — marca removida.`);
    }
    // `cotaNegada` no ramo de SUCESSO: coleta cortada no meio pelo orçamento devolve lotes
    // de verdade e cai aqui — sem este número a linha vira medição sadia da fonte.
    // Lista cortada vai para a LINHA da saúde (06/11): até aqui só aparecia no log da varredura de sumidos, e a busca
    // por "leiloeiro que só lê a 1ª página" dependia de baixar o log. Palavra 'cortada', nunca 'parcial' (o stale lê
    // 'parcial' no motivo como coleta incompleta).
    // #410 (16/11): lacuna por ID — candidato que não está no acervo nem foi recusado de propósito (não-imóvel etc.).
    const foraDoAcervo = semBD || dryrun ? null : await contarForaDoAcervo(supabase, idsCandidatos, { descontarRecusados: true });
    await registrarSaude(supabase, tenant.fonte, prontos, cfg.chave, { enumerados, candidatos, cotaNegada, foraDoAcervo, ...(listaCortada ? { motivo: `lista cortada: ${listaCortada}` } : {}) });
    await desligarEncerrados(supabase, tenant, encerradosAtivos, situacaoAtivos);
    // VARREDURA DE SUMIDOS, opt-in (10/10, #195). O motor só revisita o que o CATÁLOGO lista: lote
    // que saiu do site nunca é reaberto, e sem data de leilão nunca expira — LEJE tinha 12 de 15
    // ativos parados há semanas. `cfg.sumidoDias`: ativo desta fonte sem atualização há N dias
    // (= ausente do catálogo em várias rodadas seguidas) sai como 'sumiu_da_fonte'. Só roda quando
    // a enumeração FUNCIONOU e foi lida INTEIRA (enumerados <= maxLotes); lista cortada pelo teto
    // não prova ausência, e rodada cortada pelo orçamento (semCota) também não. `.select()` prova o
    // que saiu (forma nº 3).
    if (cfg.sumidoDias > 0 && enumerados > 0 && enumerados <= maxLotes && !estado.semCota && !cotaNegada && !cfg.maxRefresh) {
      const corte = new Date(Date.now() - cfg.sumidoDias * 864e5).toISOString();
      const { data: sumidos, error: eSum } = await supabase.from('imoveis_leilao')
        .update({ ativo: false, suprimido_motivo: 'sumiu_da_fonte' })
        .eq('fonte', tenant.fonte).eq('ativo', true).lt('atualizado_em', corte).select('id');
      if (eSum) console.error(`[${tenant.fonte}] varredura de sumidos falhou:`, eSum.message);
      else console.log(`[${tenant.fonte}] varredura: ${sumidos?.length || 0} lote(s) fora do catálogo há ${cfg.sumidoDias}+ dias → sumiu_da_fonte`);
    }
    // SUMIDOS PELA LISTA (22/10, #277) — vale para TODA fonte do motor, não só as com `sumidoDias`. A prova é
    // exata: lote ativo desta fonte que NÃO está na enumeração lida inteira saiu do site. (A regra de cima usa
    // `atualizado_em`, que confunde "não foi relido por orçamento" com "sumiu" — por isso era opt-in.) Media em
    // 22/10: JELEILOES 84 de 147 ativos sem regravar, ALBERTOMACEDO 10 de 28, GIORDANO 8 de 14. Freio relativo
    // ao acervo: mais de 50% (ou de 5, em fonte pequena) sumindo de uma vez é lista ruim, não site esvaziado.
    // Leilão sem lance apurado há < 15 dias fica (janela da proposta de compra, mesma regra do coletor principal).
    if (listaCompleta && idsEnumerados?.size && !estado.semCota && !cotaNegada) {
      const ativos = [];
      for (let de = 0; ; de += 1000) {
        const { data, error: eAt } = await supabase.from('imoveis_leilao').select('id,fonte_id,resultado_leilao,resultado_apurado_em,atualizado_em')
          .eq('fonte', tenant.fonte).eq('ativo', true).order('id').range(de, de + 999);
        if (eAt) { console.error(`[${tenant.fonte}] sumidos pela lista: leitura falhou (${eAt.message}) — pulado`); ativos.length = 0; break; }
        ativos.push(...data);
        if (data.length < 1000) break;
      }
      const janela = Date.now() - 15 * 864e5;
      const fora = ativos.filter(a => !idsEnumerados.has(a.fonte_id)
        && !(['sem_lance', 'indeterminado'].includes(a.resultado_leilao) && Date.parse(a.resultado_apurado_em || 0) > janela));
      // Acima do freio (mais da metade de uma vez), só sai o que está fora há dias com a lista do tamanho de sempre
      // (sweep-trava.sumidosLiberados, #277): o freio protege da lista ruim de UMA rodada sem travar para sempre a
      // fonte pequena em que o fantasma acumulou (GIORDANO 14 de 23).
      let historico = [];
      if (fora.length) {
        const { data: h, error: eH } = await supabase.from('fonte_saude').select('enumerados')
          .eq('fonte', tenant.fonte).in('status', ['ok', 'degradado']).not('enumerados', 'is', null)
          .order('executado_em', { ascending: false }).limit(10);
        if (eH) console.warn(`[${tenant.fonte}] sumidos pela lista: histórico de enumeração ilegível (${eH.message}) — freio sem alívio`);
        else historico = h || [];
      }
      const { liberar, motivo: mFreio } = sumidosLiberados({ fora, ativos: ativos.length, enumerados: idsEnumerados.size, historico });
      if (mFreio) console.warn(`[${tenant.fonte}] sumidos pela lista: ${mFreio}`);
      if (liberar.length) {
        const { data: saiu, error: eF } = await supabase.from('imoveis_leilao').update({ ativo: false, suprimido_motivo: 'sumiu_da_fonte' })
          .in('id', liberar.map(a => a.id)).eq('ativo', true).select('id');
        if (eF) console.error(`[${tenant.fonte}] sumidos pela lista: desligamento falhou (${eF.message})`);
        else console.log(`[${tenant.fonte}] sumidos pela lista: ${saiu.length} lote(s) que saíram do site → sumiu_da_fonte`);
      }
    } else if (!listaCompleta && listaCortada) console.log(`[${tenant.fonte}] sumidos pela lista: pulado — lista incompleta (${listaCortada})`);
    await apurarVencidos(supabase, fetchFonte, tenant, cfg);
    await registrarConhecimento(supabase, { fonte: tenant.fonte, ...cfg.conhecimento, qualidade: qualidadeColeta(prontos) });
  }
  if (dryrun) console.log(`\nPara gravar, rode com ${rotulo}_DRYRUN=0.`);
  } finally { await motor.fechar?.(); }
}

// ENCERRADO NA PRÓPRIA PÁGINA (26/10, #277). Lote ativo que a releitura achou encerrado sai do acervo — antes era só
// contado e seguia ativo enquanto o site o listasse — e lote SEM data (GIORDANO: 14 judiciais sem praça) nunca
// expira pela limpeza por data. Sai como `praca_vencida` (a apuração continua a alcançá-lo e o "sem lance" volta
// para proposta, regra de 14/10). Se o banco conhece uma praça FUTURA, NÃO sai: a página diz uma coisa e o dado
// outra, e o "encerrado" do parser pode ser o errado (RAFAELLEILOEIRO 26/10: lote.status 2, leilão "Aberto para
// lances", 2º leilão 27/10) — fica no log como conflito. Retido na janela de proposta (sem lance/indeterminado
// apurado há < 15 dias) fica. `.select()` prova o que saiu.
// SUSPENSO (14/12): a página que diz "suspenso" com todas as letras (`det.suspenso`) não é sem lance — não houve
// leilão, e lote suspenso não recebe proposta. Com a praça já PASSADA sai na hora como `leilao_suspenso`, sem a janela
// de 15 dias (SIMONLEILOES: 5 suspensos apurados como `sem_lance` seguiam na vitrine). Fora de `praca_vencida`, a
// apuração não o traz de volta.
// SINALIZADO (24/12, dono: "sinaliza como retirado ou suspenso"): com praça FUTURA, ou sem data, o lote NÃO sai do ar —
// recebe `situacao_site` e o cliente vê a marca. Passada a data, a limpeza por data o tira como qualquer outro.
export function classificarEncerrados(linhas, agora = Date.now(), situacao = new Map()) {
  const janela = agora - 15 * 864e5;
  const ids = [], conflito = [], suspensoIds = [], sinalizar = [];
  for (const l of linhas || []) {
    const sit = situacao.get(l.fonte_id) || null;
    if (!sit && ['sem_lance', 'indeterminado'].includes(l.resultado_leilao) && Date.parse(l.resultado_apurado_em || 0) > janela) continue;
    // data_fim é DATA (meia-noite): o dia inteiro ainda vale.
    const ult = Math.max(...[l.data_leilao, l.data_leilao_2, l.data_fim && `${String(l.data_fim).slice(0, 10)}T23:59:59-03:00`]
      .map(d => Date.parse(d || '')).filter(Number.isFinite), -Infinity);
    if (sit && (ult > agora || ult === -Infinity)) { sinalizar.push({ id: l.id, situacao: sit, nova: l.situacao_site !== sit }); continue; }
    if (sit === 'suspenso') { suspensoIds.push(l.id); continue; }
    (ult > agora ? conflito : ids).push(l.id);
  }
  return { ids, conflito, suspensos: suspensoIds, sinalizar };
}

async function desligarEncerrados(supabase, tenant, fids, situacao = new Map(), dryrun = false) {
  if (!fids?.length || !supabase) return;
  const { data: linhas, error } = await supabase.from('imoveis_leilao')
    .select(`id,fonte_id,data_leilao,data_leilao_2,data_fim,resultado_leilao,resultado_apurado_em${dryrun ? '' : ',situacao_site'}`)
    .eq('fonte', tenant.fonte).eq('ativo', true).in('fonte_id', fids.slice(0, 500));
  if (error) { console.error(`[${tenant.fonte}] encerrados na página: leitura falhou (${error.message}) — seguem ativos`); return; }
  const { ids, conflito, suspensos, sinalizar } = classificarEncerrados(linhas, Date.now(), situacao);
  if (dryrun) {
    const porId = new Map(linhas.map((l) => [l.id, l.fonte_id]));
    for (const s of sinalizar) console.log(`   (ensaio) ${porId.get(s.id)} → marcaria como ${s.situacao}, no ar`);
    console.log(`   (ensaio) na página: ${sinalizar.length} a sinalizar · ${suspensos.length} suspenso(s) e ${ids.length} encerrado(s) sairiam · ${conflito.length} em conflito`);
    return;
  }
  for (const sit of ['retirado', 'suspenso']) {
    const novos = sinalizar.filter((s) => s.situacao === sit && s.nova).map((s) => s.id);
    if (!novos.length) continue;
    const { data: sin, error: eSin } = await supabase.from('imoveis_leilao').update({ situacao_site: sit })
      .in('id', novos).eq('ativo', true).select('id');
    if (eSin) console.error(`[${tenant.fonte}] ${sit} na página: a marca não gravou (${eSin.message})`);
    else console.log(`[${tenant.fonte}] ${sit} na página: ${sin.length} lote(s) sinalizados, seguem no ar`);
  }
  if (conflito.length) console.warn(`[${tenant.fonte}] encerrados na página: ${conflito.length} lote(s) com praça FUTURA no banco e "encerrado" na página — mantidos (conferir o parser)`);
  if (suspensos.length) {
    const { data: sus, error: eS } = await supabase.from('imoveis_leilao').update({ ativo: false, suprimido_motivo: 'leilao_suspenso' })
      .in('id', suspensos).eq('ativo', true).select('id');
    if (eS) console.error(`[${tenant.fonte}] suspensos na página: desligamento falhou (${eS.message})`);
    else console.log(`[${tenant.fonte}] suspensos na página: ${sus.length} lote(s) ativos → leilao_suspenso`);
  }
  if (!ids.length) return;
  const { data: saiu, error: eU } = await supabase.from('imoveis_leilao').update({ ativo: false, suprimido_motivo: 'praca_vencida' })
    .in('id', ids).eq('ativo', true).select('id');
  if (eU) console.error(`[${tenant.fonte}] encerrados na página: desligamento falhou (${eU.message})`);
  else console.log(`[${tenant.fonte}] encerrados na página: ${saiu.length} lote(s) ativos que o site diz encerrados → praca_vencida`);
}

// APURAÇÃO NA PRÓPRIA FONTE, opt-in (20/10): fonte cuja API diz o desfecho do lote (`cfg.apurarAusentes`,
// hoje só a Ares) apura aqui os ativos com prazo vencido e sem resultado — o cron de apuração não os
// alcança (venda direta fica fora dele; a página SPA não tem texto para o regex). Grava pelo mesmo
// `patchDaApuracao` do cron; o filtro de resultado ainda aberto na escrita não pisa apuração feita no meio, e `.select()` prova o que gravou.
async function apurarVencidos(supabase, fetchFonte, tenant, cfg) {
  if (typeof cfg.apurarAusentes !== 'function') return;
  // Mesma fila do cron: ativo OU desligado por praça vencida (o sem_lance volta à vitrine, para
  // proposta — regra do dono de 14/10), resultado nulo ou indeterminado, fim nos últimos 30 dias.
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10); // dia em Brasília
  const desde = new Date(Date.now() - 33 * 864e5).toISOString().slice(0, 10);
  // Um `.or()` só por consulta (dois viram parâmetros repetidos); o par ativo/praça vencida sai em JS.
  const { data: linhas, error } = await supabase.from('imoveis_leilao')
    .select('id,url_lote,resultado_apuracao_tentativas,ativo,suprimido_motivo').eq('fonte', tenant.fonte)
    .or('resultado_leilao.is.null,resultado_leilao.eq.indeterminado')
    .lt('data_fim', hoje).gte('data_fim', desde).limit(300);
  if (error) { console.error(`[${tenant.fonte}] apuração: não li os vencidos:`, error.message); return; }
  const cand = (linhas || []).filter(l => l.ativo || l.suprimido_motivo === 'praca_vencida').slice(0, 100);
  if (!cand.length) return;
  let lidos;
  try { lidos = await cfg.apurarAusentes(cand, { fetchFonte, tenant }); } catch (e) {
    console.error(`[${tenant.fonte}] apuração: ${e.message}`); return;
  }
  let gravados = 0, abertos = 0;
  for (const { cand: c, achado, status } of lidos) {
    if (!achado) { abertos++; console.log(`[${tenant.fonte}] apuração: ${c.id} segue sem desfecho (status ${status}).`); continue; }
    const patch = { ...patchDaApuracao(achado, { tabela: 'imoveis_leilao', tentativasAntes: c.resultado_apuracao_tentativas, religarSeNaoVendido: c.ativo === false }), resultado_origem: `api_${cfg.chave}` };
    const { data: ok, error: eUp } = await supabase.from('imoveis_leilao').update(patch).eq('id', c.id)
      .or('resultado_leilao.is.null,resultado_leilao.eq.indeterminado').select('id');
    if (eUp) console.error(`[${tenant.fonte}] apuração: ${c.id} não gravou:`, eUp.message);
    else if (ok?.length) gravados++;
  }
  console.log(`[${tenant.fonte}] apuração pela API: ${gravados} resultado(s) gravado(s) de ${cand.length} vencido(s)${abertos ? `, ${abertos} sem desfecho` : ''}.`);
}

// Recon: enumera 1 tenant e disseca o 1º lote (o mesmo debugRecon dos scrapers de origem).
async function debugRecon(fetchFonte, cfg) {
  for (const tenant of cfg.tenants) {
    console.log(`\n🔎 ${tenant.fonte} RECON — ${tenant.base}${tenant.catalogo ?? cfg.catalogo}`);
    const { urls } = await enumerar(fetchFonte, tenant, cfg, { maxPages: cfg.maxPages || 3, debug: true });
    console.log(`   ${urls.length} lote(s): ${JSON.stringify(urls.slice(0, 4))}`);
    if (urls[0]) {
      const { html, via } = await fetchFonte(urls[0]);
      if (html) {
        const det = await cfg.parse.parseDetalhe(html, urls[0], { fetchFonte, tenant });
        if (!det) { console.log(`   detalhe ${urls[0]} (via ${via}) → null (parser não conseguiu ler)`); continue; }
        console.log(`   detalhe ${urls[0]} (via ${via}) →`, JSON.stringify({ ...det, anexos: (det.anexos || []).length + ' docs' }, null, 2));
      }
    }
  }
}
