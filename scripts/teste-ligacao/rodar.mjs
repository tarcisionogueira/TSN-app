// Faz uma ligação de mentira com a TELA REAL (LigacaoWa) num navegador de verdade e confere som e gravação.
// Uso: node scripts/teste-ligacao/rodar.mjs <chrome|android|firefox|safari|iphone>  (precisa de selenium-webdriver e ffmpeg)
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'vite';
import { Builder, By, Capabilities } from 'selenium-webdriver';

/** Duração e volume de cada lado na gravação. Sem ffmpeg, só o tamanho: confira o artefato depois. */
function conferir(arq) {
  const bytes = fs.statSync(arq).size;
  const wav = `${arq}.wav`;
  if (spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', arq, '-ac', '1', '-ar', '16000', wav]).status !== 0) return { bytes, som: 'NÃO conferido nesta máquina (sem ffmpeg)', falhasDoAudio: bytes > 15000 ? [] : ['gravação pequena demais'] };
  const volume = (ss, t) => Number(/max_volume: (-?[\d.]+|-inf)/.exec(spawnSync('ffmpeg', ['-ss', ss, '-t', t, '-i', wav, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' }).stderr)?.[1] ?? NaN);
  const segundos = Number((fs.statSync(wav).size / 32000).toFixed(1));
  const mic = volume('0.3', '2.5'), pessoa = volume('9', '5');
  const falhasDoAudio = [];
  if (!(segundos > 12)) falhasDoAudio.push('gravação curta');
  if (!(mic > -60)) falhasDoAudio.push('meu microfone não entrou na gravação');
  if (!(pessoa > -45)) falhasDoAudio.push('a pessoa não entrou na gravação');
  return { bytes, segundos, kbps: Number((bytes * 8 / segundos / 1000).toFixed(1)), volume_mic_db: mic, volume_pessoa_db: pessoa, falhasDoAudio };
}
if (process.argv[2] === '--conferir') { console.log(conferir(process.argv[3])); process.exit(0); }

const alvo = process.argv[2] || 'chrome';
const aqui = path.dirname(process.argv[1]);
const falso = path.resolve(aqui, 'apiCall-falso.js');
const servidor = await createServer({ configFile: false, root: process.cwd(), logLevel: 'error', server: { port: 5199, host: true },
  esbuild: { jsx: 'automatic' }, plugins: [{ name: 'api-falsa', enforce: 'pre', resolveId: (id) => (/\/apiCall$/.test(id) ? falso : null) }] });
await servidor.listen();

const chrome = (extra = {}) => new Capabilities({ browserName: 'chrome', 'goog:chromeOptions': { args: ['--headless=new', '--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'], ...extra } });
const CAPS = {
  chrome: () => chrome(),
  android: () => chrome({ mobileEmulation: { deviceMetrics: { width: 393, height: 851, pixelRatio: 2.75, touch: true }, userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' } }),
  firefox: () => new Capabilities({ browserName: 'firefox', 'moz:firefoxOptions': { args: ['-headless'], prefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true, 'media.peerconnection.ice.obfuscate_host_addresses': false, 'media.peerconnection.ice.loopback': true } } }),
  safari: () => new Capabilities({ browserName: 'safari', 'webkit:WebRTC': { DisableInsecureMediaCapture: true } }),
  iphone: () => new Capabilities({ browserName: 'safari', platformName: 'iOS', 'safari:useSimulator': true, 'safari:deviceType': 'iPhone', 'webkit:WebRTC': { DisableInsecureMediaCapture: true } }),
};
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const saida = { alvo };
let d;
try {
  const b = new Builder().withCapabilities(CAPS[alvo]());
  // safaridriver já aberto pelo workflow: o simulador demora mais do que o Selenium espera para subir o dele.
  if (['safari', 'iphone'].includes(alvo)) b.usingServer('http://localhost:4444');
  d = await b.build();
  const c = await d.getCapabilities();
  saida.navegador = `${c.get('browserName')} ${c.get('browserVersion')} ${c.get('platformName')} ${c.get('safari:platformVersion') || ''}`.trim();
  await d.manage().setTimeouts({ script: 30000 });
  await d.get('http://localhost:5199/scripts/teste-ligacao/index.html');
  const ler = (s) => d.executeScript(`return (${s})`);
  const ate = async (o, s, seg) => { for (let i = 0; i < seg * 2; i++) { if (await ler(s)) return; await dormir(500); } throw new Error(`não aconteceu: ${o}`); };
  await ate('tela carregada', `!!window.T && document.body.innerText.includes('Ligação autorizada')`, 40);
  saida.recursos = await ler(`({ ua: navigator.userAgent, telaAcesa: !!navigator.wakeLock, tipos: ['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].filter((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) })`);
  // O simulador do iPhone às vezes engole o toque do WebDriver: insiste até a tela reagir e registra quantos foram.
  const tocar = async (nome, reagiu) => {
    for (let n = 1; n <= 6; n++) {
      const b = await d.findElement(By.xpath(`//button[contains(., '${nome}')]`));
      // Dois toques nativos sem reação: aciona pela página. Prova o resto do caminho, mas NÃO o toque do dedo (fica registrado).
      if (n <= 2) await b.click(); else { await d.executeScript('arguments[0].click()', b); saida.toqueSimuladoPelaPagina = true; }
      for (let i = 0; i < 8; i++) { if (await ler(reagiu)) { (saida.toques ||= {})[nome] = n; return; } await dormir(500); }
    }
    throw new Error(`o toque em "${nome}" não chegou à tela`);
  };
  await tocar('Ligar', `![...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Ligar')`);
  await ate('ligação atendida e gravando', `document.body.innerText.includes('Gravando')`, 40);
  await dormir(6000);
  // Corta o microfone: daqui em diante só a voz da pessoa pode estar na gravação.
  await tocar('Microfone', `[...document.querySelectorAll('button')].some((b) => b.textContent.includes('Mudo'))`);
  await dormir(9000);
  saida.tela = await ler('document.body.innerText');
  saida.audio = await ler(`(() => { const a = document.querySelector('audio'); return { tocando: !a.paused, tempo: a.currentTime }; })()`);
  await tocar('Desligar', `![...document.querySelectorAll('button')].some((b) => b.textContent.includes('Desligar'))`);
  await ate('gravação enviada', '!!window.T.b64', 20);
  saida.mime = await ler('window.T.blob.type');
  const total = await ler('window.T.b64.length');
  let b64 = '';
  while (b64.length < total) b64 += await ler(`window.T.b64.slice(${b64.length}, ${b64.length + 200000})`);
  await ate('resumo avisado', `document.body.innerText.includes('Resumo da ligação pronto')`, 10);
  saida.avisos = await ler('window.avisos');
  fs.mkdirSync('saida-ligacao', { recursive: true });
  const arq = `saida-ligacao/${alvo}.${/mp4/.test(saida.mime) ? 'm4a' : /ogg/.test(saida.mime) ? 'ogg' : 'webm'}`;
  fs.writeFileSync(arq, Buffer.from(b64, 'base64'));
  Object.assign(saida, conferir(arq));
  const falhas = [];
  if (!saida.audio.tocando || saida.audio.tempo < 5) falhas.push('a voz da pessoa não tocou');
  falhas.push(...(saida.falhasDoAudio || []));
  saida.resultado = falhas.length ? `FALHOU: ${falhas.join('; ')}` : 'OK';
} catch (e) {
  saida.resultado = `FALHOU: ${e.message}`;
  if (d) await d.takeScreenshot().then((f) => { fs.mkdirSync('saida-ligacao', { recursive: true }); fs.writeFileSync(`saida-ligacao/${alvo}-falha.png`, Buffer.from(f, 'base64')); }).catch((x) => console.warn('sem foto:', x.message));
  if (d) saida.estado = await d.executeScript('return { texto: document.body.innerText, avisos: window.avisos, T: window.T && { resposta: !!T.resposta, atendida: T.atendida, erroPessoa: T.erroPessoa, ice: T.pc && T.pc.iceConnectionState, cand: (T.resposta || "").match(/a=candidate.*/g) } }').catch((x) => x.message);
} finally {
  await d?.quit().catch((e) => console.warn('fechar navegador:', e.message));
  await servidor.close();
}
console.log(JSON.stringify(saida, null, 1));
process.exit(saida.resultado === 'OK' ? 0 : 1);
