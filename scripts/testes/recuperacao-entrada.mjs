// A recuperação da troca de versão (index.html): roda o bloco inline de verdade, com um navegador de mentira.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

// O navegador troca CRLF por LF antes de calcular o hash.
const ler = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const bloco = (html) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((t) => t.includes('RECUPERAÇÃO DA TROCA DE VERSÃO'));
let falhas = 0, total = 0;
const ok = (cond, nome) => { total++; if (!cond) falhas++; console.log(`${cond ? '✓' : '✗'} ${nome}`); };

const codigo = bloco(ler('index.html'));
ok(!!codigo && codigo === bloco(ler('atendimento.html')), 'bloco idêntico nas duas páginas');
ok(ler('vercel.json').includes(`'sha256-${createHash('sha256').update(codigo).digest('base64')}'`), 'hash do bloco na CSP');

const O = 'https://x.test';
function pagina({ guardado = {}, online = true, montado = false, semStorage = false } = {}) {
  const el = (tag) => ({ tag, childNodes: [], style: {}, setAttribute() {}, appendChild(c) { this.childNodes.push(c); } });
  const raiz = el('div'); if (montado) raiz.childNodes.push(el('main'));
  const ouvintes = {}, esperas = [], idas = [];
  const storage = {
    getItem: (k) => { if (semStorage) throw new Error('bloqueado'); return guardado[k] ?? null; },
    setItem: (k, v) => { if (semStorage) throw new Error('bloqueado'); guardado[k] = v; },
    removeItem: (k) => { delete guardado[k]; },
  };
  const ctx = {
    URL, JSON, String, Date, navigator: { onLine: online }, sessionStorage: storage,
    location: { origin: O, href: `${O}/?utm_source=a#/veiculos`, replace: (u) => idas.push(u), reload: () => idas.push('reload') },
    document: { readyState: 'complete', getElementById: () => raiz, createElement: el, addEventListener() {} },
    setTimeout: (f, ms) => esperas.push([f, ms]),
    addEventListener: (t, f) => { (ouvintes[t] ||= []).push(f); },
  };
  ctx.window = ctx;
  vm.runInNewContext(codigo, ctx);
  const erro = (target) => ouvintes.error.forEach((f) => f({ target }));
  const textos = () => JSON.stringify(raiz.childNodes);
  return { erro, esperas, idas, textos, ouvintes, raiz, guardado };
}
const SCRIPT = { tagName: 'SCRIPT', src: `${O}/assets/main-abc.js` };

{ const p = pagina(); p.erro(SCRIPT); p.erro(SCRIPT);
  ok(p.esperas.length === 1 && p.esperas[0][1] === 1500, 'main.js sumiu: agenda UMA recarga, mesmo com dois erros');
  ok(p.textos().includes('Atualizando'), 'mostra texto em vez de tela branca');
  p.esperas[0][0]();
  ok(/\?utm_source=a&_r=\d+#\/veiculos$/.test(p.idas[0]), 'recarrega na mesma rota, mantendo a origem da campanha'); }
{ const guardado = {}; const ms = [];
  for (let i = 0; i < 7; i++) { const p = pagina({ guardado }); p.erro(SCRIPT); ms.push(p.esperas[0]?.[1] ?? (p.textos().includes('Recarregar') ? 'botao' : '?')); }
  ok(ms.join() === '1500,4000,8000,15000,20000,botao,botao', `para depois de 5 e oferece o botão (${ms})`); }
{ const guardado = { bp_entrada: JSON.stringify({ n: 5, em: Date.now() - 200000 }) }; const p = pagina({ guardado }); p.erro(SCRIPT);
  ok(p.esperas[0]?.[1] === 1500, 'falha antiga não conta'); }
{ const p = pagina({ semStorage: true }); p.erro(SCRIPT); ok(!p.esperas.length && p.textos().includes('Recarregar'), 'sem como contar: só o botão, nunca laço'); }
{ const p = pagina({ online: false }); p.erro(SCRIPT); ok(!p.esperas.length && p.textos().includes('Sem conexão'), 'sem internet: avisa');
  p.ouvintes.online[0](); ok(p.idas.length === 1, 'recarrega quando a internet volta'); }
{ const p = pagina({ montado: true }); p.erro(SCRIPT); ok(!p.esperas.length && p.raiz.childNodes.length === 1, 'app já na tela: não mexe'); }
{ const p = pagina();
  p.erro({ tagName: 'SCRIPT', src: 'https://connect.facebook.net/x.js' }); p.erro({ tagName: 'IMG', src: `${O}/assets/a.png` });
  p.erro({ tagName: 'LINK', rel: 'modulepreload', href: `${O}/assets/a.js` }); p.erro(undefined);
  ok(!p.esperas.length, 'pixel bloqueado, imagem e pré-carga não recarregam a página'); }
{ const p = pagina(); p.erro({ tagName: 'LINK', rel: 'stylesheet', href: `${O}/assets/main.css` }); ok(p.esperas.length === 1, 'CSS principal sumiu: recarrega'); }

console.log(`\n${total - falhas}/${total}`);
process.exit(falhas ? 1 : 0);
