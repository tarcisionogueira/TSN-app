#!/usr/bin/env node
/**
 * O NAVEGADOR DO CELULAR AGUENTA? (30/11) — roda no Termux depois de instalar o Chromium (`pkg install chromium`).
 * Pedir pela fila: insert into celular_tarefas (comando, args) values ('teste', '{"nome":"navegador-celular"}');
 *
 * Mede, sem gravar nada no acervo: (1) o Chromium abre em modo sem tela; (2) quanto tempo e memória cada página
 * custa; (3) se as páginas das fontes que hoje só rodam no PC chegam com conteúdo ou com desafio anti-robô.
 * Página com desafio NÃO é sucesso: "abriu" e "trouxe o que o coletor precisa" são perguntas diferentes.
 */
import '../lib/env-runner.mjs';
import { existsSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';

const CANDIDATOS = [process.env.PUPPETEER_EXECUTABLE_PATH, '/data/data/com.termux/files/usr/bin/chromium-browser',
  '/data/data/com.termux/files/usr/bin/chromium'].filter(Boolean);
const exe = CANDIDATOS.find((p) => existsSync(p));
if (!exe) { console.log('SEM CHROMIUM — rode `pkg install x11-repo && pkg install chromium` no Termux.'); process.exit(1); }

// Uma página por fonte que hoje depende do PC. `marcador` = o que prova conteúdo de verdade (não basta o 200).
const PAGINAS = [
  { fonte: 'controle', url: 'https://example.com/', marcador: /Example Domain/i },
  { fonte: 'HASTA', url: 'https://www.hastaleiloes.com.br/', marcador: /leil[ãa]o|lote/i },
  { fonte: 'PW', url: 'https://www.pwleiloes.com.br/', marcador: /leil[ãa]o|lote/i },
  { fonte: 'VENDASGOV', url: 'https://imoveis.vendasgov.serpro.gov.br/', marcador: /im[óo]ve|venda|licita/i },
  { fonte: 'SUPERBID', url: 'https://www.superbid.net/', marcador: /leil[ãa]o|lote|superbid/i },
];
const desafio = (h) => /just a moment|challenge-platform|cf-chl|attention required|um momento, por favor|captcha/i.test(String(h).slice(0, 6000));
const mb = (b) => Math.round(b / 1048576);

const puppeteer = (await import('puppeteer')).default;
console.log(`chromium: ${exe}\nmemória livre antes: ${mb(freemem())} de ${mb(totalmem())} MB`);
const t0 = Date.now();
const browser = await puppeteer.launch({ executablePath: exe, headless: 'new',
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-zygote', '--single-process'] });
console.log(`abriu em ${Date.now() - t0} ms · versão ${await browser.version()}`);
let falhas = 0;
for (const p of PAGINAS) {
  const page = await browser.newPage();
  const t = Date.now();
  try {
    await page.goto(p.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await new Promise((r) => setTimeout(r, 4000));
    const html = await page.content();
    const ok = !desafio(html) && p.marcador.test(html);
    if (!ok) falhas++;
    console.log(`${ok ? '✓' : '✗'} ${p.fonte.padEnd(10)} ${String(Date.now() - t).padStart(6)} ms · ${String(html.length).padStart(7)} bytes · ${desafio(html) ? 'DESAFIO anti-robô' : p.marcador.test(html) ? 'conteúdo ok' : 'sem o marcador'} · livre ${mb(freemem())} MB`);
  } catch (e) {
    falhas++;
    console.log(`✗ ${p.fonte.padEnd(10)} ${String(Date.now() - t).padStart(6)} ms · erro: ${String(e.message).slice(0, 120)}`);
  } finally { await page.close().catch(() => {}); }
}
await browser.close();
console.log(`\n${falhas ? `${falhas} página(s) sem conteúdo útil` : 'todas as páginas com conteúdo'} · total ${Math.round((Date.now() - t0) / 1000)} s`);
process.exit(falhas && falhas === PAGINAS.length ? 1 : 0);
