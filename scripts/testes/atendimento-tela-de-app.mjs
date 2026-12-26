// O Atendimento é tela de app: sem rodapé do site, a página não rola, e a conversa acompanha o teclado (26/12, print do dono).
// Precisa de navegador: roda só em .github/workflows/teste-tela-atendimento.yml (nunca no notebook do dono).
// O banco é simulado; nenhuma chamada sai para fora.
import { webkit, chromium, devices } from 'playwright';
import { mkdirSync } from 'node:fs';

const BASE = 'http://127.0.0.1:4173';
const UID = '00000000-0000-4000-8000-000000000001', CH = '00000000-0000-4000-8000-0000000000c1';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(Date.now() / 1000) + 86400;
const user = { id: UID, aud: 'authenticated', role: 'authenticated', email: 'teste@example.com', app_metadata: {}, user_metadata: {}, factors: [], created_at: '2026-01-01T00:00:00Z' };
const sessao = { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: UID, exp, aal: 'aal1', role: 'authenticated' })}.x`, refresh_token: 'r', token_type: 'bearer', expires_in: 86400, expires_at: exp, user };
const agora = new Date().toISOString();
const TABELAS = {
  perfis: [{ id: UID, role: 'admin', ativo: true, nome: 'Teste', telefone: '75999990000', endereco_cidade: 'Salvador', endereco_uf: 'BA', lgpd_aceito: true, cpf_hash: 'x', boas_vindas_em: agora }],
  email_caixa: [
    { id: 'e1', direcao: 'entrada', pasta: 'entrada', caixa: 'contato', de_email: 'pessoa@example.com', de_nome: 'Remetente Teste', para: 'contato@example.com', assunto: 'Assunto de teste', texto: 'Texto', lido: false, criado_em: agora, anexos: [] },
    { id: 'e2', direcao: 'entrada', pasta: 'triagem', caixa: 'contato', de_email: 'outra@example.com', de_nome: 'Com Anexo', para: 'contato@example.com', assunto: 'Documento', texto: 'Texto', lido: false, criado_em: agora, anexos: [] },
  ],
  chamados: [{ id: CH, titulo: 'Contato Teste', user_nome: 'Contato Teste', canal: 'whatsapp', status: 'em_atendimento', criado_em: agora, atualizado_em: agora }],
  chamados_mensagens: Array.from({ length: 40 }, (_, i) => ({ id: `m${i}`, chamado_id: CH, autor_tipo: i % 2 ? 'ia' : 'cliente', conteudo: `Mensagem número ${i} com texto suficiente para ocupar mais de uma linha na tela.`, criado_em: agora })),
};
let falhas = 0;
const ok = (c, t) => { console.log(`${c ? '✓' : '✗ FALHOU'}  ${t}`); if (!c) falhas++; };
mkdirSync('fotos', { recursive: true });

async function rodar(nome, motor, opcoes, celular) {
  const nav = await motor.launch();
  const ctx = await nav.newContext({ ...opcoes, serviceWorkers: 'block' });
  await ctx.route((u) => !u.href.startsWith(BASE), (r) => {
    const u = new URL(r.request().url());
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors });
    if (u.pathname.startsWith('/auth/v1/user')) return r.fulfill({ status: 200, headers: cors, json: user });
    if (!u.pathname.startsWith('/rest/v1/')) return r.abort();
    const tab = u.pathname.split('/')[3];
    const linhas = TABELAS[tab] || [];
    const um = (r.request().headers().accept || '').includes('pgrst.object');
    if (um && !linhas.length) return r.fulfill({ status: 406, headers: cors, json: { code: 'PGRST116', details: 'The result contains 0 rows', message: 'x' } });
    return r.fulfill({ status: 200, headers: { ...cors, 'content-range': `0-${linhas.length}/${linhas.length}` }, json: tab === 'rpc' ? null : um ? linhas[0] : linhas });
  });
  await ctx.addInitScript((s) => {
    localStorage.setItem('sb-teste-auth-token', s);
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });   // app instalado: sem a faixa de instalar
    // Teclado de mentira: o teste muda a altura e o deslocamento como o iPhone faz.
    const vv = new EventTarget(); Object.assign(vv, { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
  }, JSON.stringify(sessao));
  const p = await ctx.newPage(); p.setDefaultTimeout(12000);
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(`–  [${nome}] console: ${m.text().slice(0, 300)}`); });
  p.on('pageerror', (e) => console.log(`  [${nome}] erro na página: ${e.message}`));
  try {
    await p.goto(`${BASE}/#/atendimento`);
    await p.getByText('Contato Teste').first().waitFor();
    const estado = () => p.evaluate(() => {
      window.scrollTo(0, 99999); document.body.scrollTop = 99999;
      const c = document.querySelector('.app-casca')?.getBoundingClientRect();
      return { y: scrollY + document.body.scrollTop, rodape: document.body.innerText.includes('Todos os direitos reservados'), topo: c?.top, base: c?.bottom, alt: innerHeight };
    });
    for (const tela of ['E-mail', 'Campanhas', 'Agenda', 'Painel de abordagens', 'Alertas', 'Chamados']) {
      const botao = p.locator('main').getByRole('button', { name: tela, exact: true }).first();
      if (!await botao.count()) { console.log(`–  ${nome}: tela ${tela} não aparece para este usuário`); continue; }
      await botao.click(); await p.waitForTimeout(500);
      const e = await estado();
      ok(e.y === 0 && !e.rodape && e.topo === 0 && Math.abs(e.base - e.alt) <= 1, `${nome} · ${tela}: página parada e sem rodapé ${JSON.stringify(e)}`);
      if (celular) {
        // Barra de telas (26/12): uma linha, colada no cabeçalho mesmo com o miolo rolado, sem nome cortado.
        const b = await p.evaluate(() => {
          const m = document.querySelector('.app-miolo'); const nav = m.querySelector('nav[aria-label="Telas do Atendimento"]');
          const folga = document.createElement('div'); folga.style.height = '1500px'; nav.parentElement.appendChild(folga);
          m.scrollTop = 300; const r = nav.getBoundingClientRect(); const rolou = m.scrollTop;
          const bs = [...nav.children]; const linhas = new Set(bs.map((x) => Math.round(x.getBoundingClientRect().top))).size;
          const cortados = bs.filter((x) => x.lastElementChild.scrollWidth > x.lastElementChild.clientWidth).map((x) => x.innerText);
          folga.remove(); m.scrollTop = 0;
          return { rolou, dist: Math.round(r.top - m.getBoundingClientRect().top), alt: Math.round(r.height), larg: r.width === innerWidth, n: bs.length, linhas, cortados };
        });
        ok(b.rolou === 300 && b.dist === 0 && b.linhas === 1 && b.n === 6 && b.larg && b.alt < 60 && !b.cortados.length, `${nome} · ${tela}: barra fixa em uma linha ${JSON.stringify(b)}`);
      }
      await p.screenshot({ path: `fotos/${nome}-${tela}.png` });
    }
    if (celular) {
      // E-mail (26/12): pastas e origem num botão só; a lista aparece logo ao abrir.
      await p.locator('main').getByRole('button', { name: 'E-mail', exact: true }).click();
      const msg = p.getByText('Remetente Teste').first(); await msg.waitFor();
      const y = (await msg.boundingBox()).y;
      const pastas = p.getByRole('button', { name: /^Pastas:/ });
      ok(y < 330 && await p.getByRole('button', { name: /^Lixeira/ }).count() === 0, `${nome} · e-mail: 1ª mensagem a ${Math.round(y)} px do topo, pastas recolhidas`);
      ok(/novidade em outra pasta/.test(await pastas.getAttribute('aria-label')), `${nome} · e-mail: avisa novidade em pasta recolhida`);
      const inteiro = () => p.evaluate(() => { const e = document.getElementById('caixa-pasta-atual'); return [e, ...e.children].every((x) => x.scrollWidth <= x.clientWidth); });
      ok(await inteiro(), `${nome} · e-mail: nome da pasta inteiro no botão`);
      await p.screenshot({ path: `fotos/${nome}-email-lista.png` });
      await pastas.click(); await p.waitForTimeout(200);
      const vazou = await p.evaluate(() => [...document.querySelectorAll('#caixa-pastas button')].filter((x) => x.scrollWidth > x.clientWidth).map((x) => x.innerText));
      ok(await p.locator('#caixa-pastas button').count() === 11 && !vazou.length, `${nome} · e-mail: 7 pastas e 4 origens, sem texto vazando ${JSON.stringify(vazou)}`);
      await p.screenshot({ path: `fotos/${nome}-email-pastas.png` });
      const pedido = p.waitForRequest((q) => q.url().includes('/email_caixa') && q.url().includes('enviados'));
      await p.getByRole('button', { name: /^Enviados/ }).click(); await pedido;
      ok(await p.locator('#caixa-pastas').count() === 0 && /^Pastas: Enviados/.test(await pastas.getAttribute('aria-label')), `${nome} · e-mail: escolher a pasta abre ela e recolhe o painel`);
      await p.evaluate(() => { window.__c = []; const t0 = performance.now(); const reg = (o) => window.__c.push(`${Math.round(performance.now() - t0)} ${o}`);
        for (const e of ['mousedown', 'mouseup', 'click']) document.addEventListener(e, (x) => reg(`${e} ${x.target.tagName} "${(x.target.closest('button')?.getAttribute('aria-label') || x.target.closest('button')?.innerText || '').slice(0, 30)}"`), true);
        const b = document.querySelector('[aria-controls="caixa-pastas"]'); window.__b = b;
        new MutationObserver(() => reg(`expanded=${b.getAttribute('aria-expanded')}`)).observe(b, { attributes: true, attributeFilter: ['aria-expanded'] }); });
      const est = (r) => p.evaluate((rot) => { const b = document.querySelector('[aria-controls="caixa-pastas"]'); const k = Object.keys(b).find((x) => x.startsWith('__reactProps')); let f = b[Object.keys(b).find((x) => x.startsWith('__reactFiber'))]; const est = [];
        while (f && est.length < 1) { if (typeof f.type === 'function') { let h = f.memoizedState, i = 0; while (h && i < 60) { if (typeof h.memoizedState === 'boolean') est.push(`${i}:${h.memoizedState}/${h.queue?.lastRenderedState}/${h.queue?.pending ? 'pend' : '-'}`); h = h.next; i++; } est.push(`lanes ${f.lanes}`); } f = f.return; }
        return `${rot} exp=${b.getAttribute('aria-expanded')} painel=${!!document.getElementById('caixa-pastas')} onClick=${b[k]?.onClick} ${est.join(' ')}`; }, r).then((x) => console.log(`–  ${nome} ${x}`));
      await est('antes'); await pastas.click(); await est('logo'); await p.waitForTimeout(700); await est('700ms');
      await pastas.click(); await p.waitForTimeout(300); await est('2o toque'); await pastas.click(); await p.waitForTimeout(300); await est('3o toque');
      console.log(`–  ${nome} medida: ${JSON.stringify(await p.evaluate(() => ({ c: window.__c, mesmo: window.__b === document.querySelector('[aria-controls="caixa-pastas"]'), botoes: [...document.querySelectorAll('#caixa-pastas button')].map((x) => x.innerText) })))}`);
      await p.locator('#caixa-pastas').getByRole('button', { name: 'Caixas da equipe' }).click(); await p.waitForTimeout(200);
      ok(await inteiro() && /Caixas da equipe/.test(await pastas.innerText()), `${nome} · e-mail: a origem escolhida aparece inteira no botão`);
      await p.screenshot({ path: `fotos/${nome}-email-origem.png` });
      await p.getByRole('button', { name: 'Escrever' }).click();
      const jan = p.getByRole('dialog', { name: 'Nova mensagem' }); await jan.waitFor();
      await jan.locator('input:visible, textarea:visible').first().focus();
      await p.evaluate(() => { Object.assign(visualViewport, { height: 340, offsetTop: 120 }); visualViewport.dispatchEvent(new Event('resize')); });
      const j = await jan.boundingBox();
      ok(Math.round(j.y) === 120 && Math.round(j.height) === 340, `${nome} · e-mail: janela de escrever acompanha o teclado (${Math.round(j.y)}, ${Math.round(j.height)})`);
      await p.screenshot({ path: `fotos/${nome}-email-escrever.png` });
      await p.evaluate(() => { document.activeElement.blur(); Object.assign(visualViewport, { height: innerHeight, offsetTop: 0 }); visualViewport.dispatchEvent(new Event('resize')); });
      await jan.getByRole('button', { name: /^Fechar/ }).click();
      await p.locator('main').getByRole('button', { name: 'Chamados', exact: true }).click();
    }
    await p.getByText('Contato Teste').first().click();
    const campo = p.locator('textarea[placeholder^="Responder"]'); await campo.waitFor(); await p.waitForTimeout(400);
    const e = await estado();
    ok(e.y === 0 && !e.rodape, `${nome} · conversa: página parada e sem rodapé`);
    const cx = await campo.boundingBox();
    ok(cx.y + cx.height <= e.alt && cx.y > e.alt - 200, `${nome} · campo de resposta no pé da tela (${Math.round(cx.y)} de ${e.alt})`);
    ok(await campo.evaluate((el) => { let x = el; while ((x = x.parentElement)) { const m = [...x.children].find((f) => getComputedStyle(f).overflowY === 'auto' && f.scrollHeight > f.clientHeight + 50); if (m) return m.scrollTop > 0; } return false; }), `${nome} · as mensagens rolam por dentro`);
    if (celular) {
      const caixa = () => p.evaluate(() => { const r = document.querySelector('.app-tela-cheia').getBoundingClientRect(); return { t: Math.round(r.top), h: Math.round(r.height) }; });
      const teclado = (h, o) => p.evaluate(([a, b]) => { Object.assign(visualViewport, { height: a, offsetTop: b }); visualViewport.dispatchEvent(new Event('resize')); }, [h, o]);
      await campo.focus(); await teclado(360, 250);
      let c = await caixa();
      ok(c.t === 250 && c.h === 360, `${nome} · teclado aberto: conversa ocupa só a área livre ${JSON.stringify(c)}`);
      await p.screenshot({ path: `fotos/${nome}-teclado.png` });
      await campo.blur(); await teclado(e.alt, 0); await p.waitForTimeout(500);
      c = await caixa();
      ok(c.t === 0 && Math.abs(c.h - e.alt) <= 1, `${nome} · teclado fechado: conversa volta à tela inteira ${JSON.stringify(c)}`);
      await p.screenshot({ path: `fotos/${nome}-conversa.png` });
      await p.getByRole('button', { name: 'Voltar à fila' }).click();
      await p.getByRole('button', { name: 'Atualizar a fila' }).waitFor();
      ok(true, `${nome} · voltar devolve à fila`);
    } else await p.screenshot({ path: `fotos/${nome}-conversa.png` });
    // Fora do Atendimento o site segue como era: com rodapé e rolando.
    await p.evaluate(() => { location.hash = '#/termos'; });
    await p.getByText('Todos os direitos reservados').first().waitFor({ state: 'attached' }); await p.waitForTimeout(400);
    const f = await p.evaluate(() => { window.scrollTo(0, 500); return { y: scrollY, classe: document.documentElement.className }; });
    ok(f.y > 0 && !f.classe.includes('tela-app'), `${nome} · outras telas continuam rolando ${JSON.stringify(f)}`);
  } catch (err) {
    ok(false, `${nome} · ${err.message.split('\n').slice(0, 3).join(' ')}`);
    await p.screenshot({ path: `fotos/${nome}-erro.png` }).catch(() => {});
    console.log((await p.evaluate(() => document.body.innerText).catch(() => '')).slice(0, 600));
  }
  await nav.close();
}
await Promise.all([
  rodar('iphone', webkit, devices['iPhone 13'], true),
  rodar('iphone-pequeno', webkit, { ...devices['iPhone SE'] }, true),
  rodar('computador', chromium, { viewport: { width: 1366, height: 768 } }, false),
]);
process.exit(falhas ? 1 : 0);
