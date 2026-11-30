/**
 * MOTOR DE FETCH `dom` (Passo 2 do redesenho fetch × parse) — Chromium headless (Puppeteer)
 * renderiza a página e devolve o HTML PÓS-JS. É o eixo de fetch para fonte SPA sem SSR
 * (alfa: detalhe é shell de 8KB; hasta: todo /lote/ devolve o MESMO shell de 115KB;
 * nordeste: Next App Router com RSC, 0 XHR interceptável — recons de 20/08).
 *
 * Contrato IGUAL ao do criarMotorFetch (fetch-fonte.mjs): `fetchFonte(url) → {html, via}` e
 * `estado` observável — o runner não distingue os motores. Custo: zero de Bright Data (roda
 * no runner do GitHub Actions, mesmas fontes sem Cloudflare); o preço é tempo de render.
 *
 * Falha NUNCA vira conteúdo (formas #4/#5 do CLAUDE.md): erro de navegação devolve
 * {html: null} e o runner trata como "sem detalhe"/fetch falho — jamais como fonte vazia.
 */
import puppeteer from 'puppeteer';
import { proxyIspDisponivel, proxyIspServidor, proxyIspCredenciais } from './proxy-isp.mjs';
import { argsNavegador } from '../navegador-args.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

// `usarProxyIsp` (18/09): OPT-IN — sai pelo proxy ISP do Bright Data (ver proxy-isp.mjs) em vez
// do IP da máquina. Serve para testar/rodar fontes bloqueadas por reputação de IP de datacenter
// (HASTA e companhia) SEM depender do runner residencial. Se `usarProxyIsp` for true mas as env
// vars não estiverem configuradas, cai em silêncio para o comportamento sem proxy (mesma regra
// de `brightDataDisponivel()` em `_brightdata.js`).
// `bloquearMidia` + `waitUntil` (22/10, FREITAS veículos): catálogo de 656 cards com foto nunca chegava ao
// `networkidle2` — as imagens não param de carregar e o `goto` estourava os 45 s nas duas tentativas
// ("catálogo de veículos não abriu" em 01:10 e 07:07). Para página que já vem pronta do servidor, sem
// imagem (o `src` continua no HTML) e esperando só o DOM. Default: nada muda para as outras fontes.
// `esperarSeletor` (30/10, GIORDANO): string CSS ou `(url) => string|null`. Depois do `goto`, espera esse
// seletor aparecer (até `esperarSeletorMs`) ANTES da espera fixa. Existe porque a home do leilao/index
// monta a lista por JS ("Carregando leilões…"): em 29/10 os 3 s fixos leram a página ainda vazia e o
// Giordano saiu com 0 enumerados e status falhou, com o site no ar e 94 lotes. Se o seletor não aparecer,
// segue com o HTML que houver (e loga) — quem decide se zero é zero continua sendo o motor.
// `carregarMais` (11/11, WRLEILOES): `{ texto, max, esperaMs }`. Lista que só cresce clicando num botão ("Carregar mais":
// 12 de 25 lotes na 1ª carga) — clica no botão cujo texto casa até ele sumir ou bater `max` cliques. Bateu o teto com o
// botão ainda lá = lista cortada: loga, e o HTML entregue é o que carregou (o motor não confunde com fim da lista
// porque a varredura de sumidos só roda com lista completa). Default null: nenhuma outra fonte muda.
export function criarMotorDom({ esperaMs = 2500, timeoutMs = 45000, delayAntesMs = 0, isolarSessao = false, usarProxyIsp = false, bloquearMidia = false, waitUntil = 'networkidle2', esperarSeletor = null, esperarSeletorMs = 20000, carregarMais = null } = {}) {
  const estado = { semCota: false };   // dom não usa Bright Data; campo existe pelo contrato
  const comProxy = usarProxyIsp && proxyIspDisponivel();
  let browser = null;

  async function garantir() {
    if (!browser) {
      const args = ['--no-sandbox', '--disable-setuid-sandbox'];
      if (comProxy) args.push(`--proxy-server=${proxyIspServidor()}`);
      browser = await puppeteer.launch({ headless: true, args: argsNavegador(args) });
    }
    return browser;
  }

  /** Chromium não aceita user:pass no --proxy-server; a autenticação é por página. */
  async function autenticarSeProxy(page) {
    if (comProxy) await page.authenticate(proxyIspCredenciais());
  }

  // ISOLAMENTO DE SESSÃO (07/09, JELEILOES): default false — nenhum comportamento muda pra
  // ALFA/HASTA/NORDESTE, que reusam UMA página/contexto pra todas as navegações (mais rápido).
  // JELEILOES precisou disto porque o espaçamento sozinho (`delayAntesMs`, 5s) NÃO bastou — a
  // 2ª+ requisição da mesma sessão continuou 403 mesmo com 5s de intervalo. Ou seja, não é
  // rajada por TEMPO: é a SESSÃO (cookie/fingerprint do browser) sendo marcada depois da 1ª
  // navegação. Com `isolarSessao`, cada `navegar()` abre um BrowserContext (incógnito) NOVO —
  // cada requisição volta a parecer "a primeira" da sessão, e o contexto é fechado no fim.
  async function novaPagina() {
    const b = await garantir();
    if (!isolarSessao) {
      const page = await b.newPage();
      await autenticarSeProxy(page);
      return { page, contexto: null };
    }
    const contexto = await b.createBrowserContext();
    const page = await contexto.newPage();
    await autenticarSeProxy(page);
    return { page, contexto };
  }

  // ESPAÇAMENTO ANTES de cada navegação (default 0 — nenhum comportamento muda pra
  // ALFA/HASTA/NORDESTE). Existe pro JELEILOES (07/09): a 1ª requisição da sessão sempre dá
  // 200, a 2ª+ EM SEGUIDA já dá 403 — rate-limit por RAJADA da infra Suporte Leilões, não
  // bloqueio de IP (todo recon isolado, 1 request por job, deu 200). `esperaMs` só espera
  // DEPOIS de carregar (hidratação); isto espera ANTES, entre o fim de uma navegação e o
  // início da próxima.
  async function navegar(url) {
    let page = null, contexto = null;
    try {
      if (delayAntesMs) await new Promise(r => setTimeout(r, delayAntesMs));
      ({ page, contexto } = await novaPagina());
      await page.setUserAgent(UA);
      await page.setViewport({ width: 1366, height: 900 });
      if (bloquearMidia) {
        await page.setRequestInterception(true);
        page.on('request', (r) => (['image', 'media', 'font'].includes(r.resourceType()) ? r.abort() : r.continue()));
      }
      const resp = await page.goto(url, { waitUntil, timeout: timeoutMs });
      // 4xx/5xx de verdade não é página: não entregar o corpo de erro como conteúdo.
      // E SEMPRE com log — o HASTA falhou mudo no 1º DRY-RUN e o "0 enumerados" não dizia porquê.
      if (resp && resp.status() >= 400) {
        console.error(`   [dom] HTTP ${resp.status()} em ${url}`);
        return { html: null, via: `dom-${resp.status()}`, definitivo: true };
      }
      const seletor = typeof esperarSeletor === 'function' ? esperarSeletor(url) : esperarSeletor;
      if (seletor) {
        await page.waitForSelector(seletor, { timeout: esperarSeletorMs })
          .catch(() => console.error(`   [dom] "${seletor}" não apareceu em ${Math.round(esperarSeletorMs / 1000)}s em ${url} — lendo o que houver`));
      }
      await new Promise(r => setTimeout(r, esperaMs));   // hidratação após network idle
      if (carregarMais?.texto) {
        const alvo = String(carregarMais.texto).toLowerCase();
        const max = carregarMais.max ?? 10;
        let cliques = 0;
        for (; cliques < max; cliques++) {
          // Rola até o fim antes: o botão só é montado quando a lista entra na tela (no WR, sem rolar, ele nem
          // existe no HTML do navegador sem tela).
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
          await new Promise(r => setTimeout(r, 800));
          const clicou = await page.evaluate((t) => {
            const b = [...document.querySelectorAll('button, a')].find((e) => (e.textContent || '').trim().toLowerCase() === t);
            if (!b || b.disabled) return false;
            b.click();
            return true;
          }, alvo);
          if (!clicou) break;
          await new Promise(r => setTimeout(r, carregarMais.esperaMs ?? 1500));
        }
        if (cliques === max) console.error(`   [dom] "${carregarMais.texto}" ainda visível após ${max} cliques em ${url} — lista pode estar cortada`);
      }
      const html = await page.content();
      return { html: html || null, via: 'dom' };
    } catch (e) {
      const msg = String(e.message || e);
      console.error(`   [dom] falha em ${url}: ${msg.slice(0, 120)}`);
      // Chromium morto (Target closed/Protocol error) não se recupera na mesma instância:
      // derruba a referência para o retry relançar o navegador do zero.
      // 30/10: + "Connection closed" / "Session closed" / "frame was detached" — no seco do SIMON o Chromium
      // morreu com essas mensagens, nenhuma casava, e TODOS os lotes seguintes falharam na mesma instância
      // morta (o catálogo de veículos "não abriu" em 29/10 tem essa cara: o navegador já vinha morto).
      if (/Target closed|Protocol error|disconnected|Connection closed|Session closed|frame was detached/i.test(msg)) {
        await browser?.close().catch(() => {}); browser = null;
      }
      return { html: null, via: 'dom-falha' };
    } finally {
      if (page) await page.close().catch(() => {});
      if (contexto) await contexto.close().catch(() => {});
    }
  }

  // TETO POR LOTE — o único `timeout` daqui era o do `goto` (30/08). `newPage()`,
  // `setViewport`, `page.content()` e `page.close()` são chamadas CDP SEM timeout: se o
  // Chromium encalha, elas esperam PARA SEMPRE, e o node fica ocioso enquanto isso. Achado
  // quando a 1ª rodada longa da HASTA passou de 1 h e o `ps` mostrou o `TIME` do node
  // congelado em 53 s — travamento e lentidão têm exatamente a mesma aparência de fora.
  // Com 13 lotes por rodada isso quase nunca mordia; com 592 (a releitura entrou em 29/08)
  // um único lote encalhado segura a rodada inteira e ninguém sabe por quê.
  // Chromium encalhado não desencalha sozinho: derruba o navegador para o próximo nascer limpo.
  const TETO_LOTE = timeoutMs + esperaMs + 15000;
  async function navegarComTeto(url) {
    let t = null;
    const estouro = new Promise((res) => { t = setTimeout(() => res({ __travou: true }), TETO_LOTE); });
    const r = await Promise.race([navegar(url), estouro]);
    clearTimeout(t);
    if (!r?.__travou) return r;
    console.error(`   [dom] TRAVOU em ${url} (> ${Math.round(TETO_LOTE / 1000)}s sem responder) — derrubando o Chromium.`);
    await browser?.close().catch(() => {}); browser = null;
    return { html: null, via: 'dom-travou' };
  }

  // UM retry para falha transitória (timeout de navegação, navegador caído). Sem isso, um
  // único timeout no meio da paginação encerrava a enumeração inteira: no DRY-RUN de 21/08
  // do HASTA, a página 10 estourou 45s e a listagem parou em 270 dos ~579 lotes. HTTP ≥400
  // é resposta DEFINITIVA (não transitória) e não é retentado.
  async function fetchFonte(url) {   // 2º arg (opts do contrato) não se aplica ao dom
    const r1 = await navegarComTeto(url);
    if (r1.html || r1.definitivo) return { html: r1.html, via: r1.via };
    await new Promise(r => setTimeout(r, 2000));
    console.error(`   [dom] retentando ${url}`);
    const r2 = await navegarComTeto(url);
    return { html: r2.html, via: r2.via };
  }

  async function fechar() {
    if (browser) { await browser.close().catch(() => {}); browser = null; }
  }

  return { fetchFonte, estado, fechar };
}
