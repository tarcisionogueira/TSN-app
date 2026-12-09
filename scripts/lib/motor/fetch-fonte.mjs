/**
 * MOTOR DE FETCH (Passo 0 do redesenho fetch × parse) — extraído SEM MUDANÇA de comportamento
 * dos scrapers scraper-leilaopro.mjs e scraper-emiliomatos.mjs, que traziam este mesmo código
 * copiado (fetchLP / fetchEM). Estratégia única: tenta a via GRÁTIS (fetch direto do runner) e,
 * se vier vazio/challenge/erro, cai para BRIGHT DATA respeitando a cota (proposito por fonte).
 *
 * É esta função que a matriz do desenho chama de "gratis" e "bd" ao mesmo tempo: quem trabalha
 * na via grátis (leffa) nunca chega ao BD; quem é Cloudflare (leilaobrasil) sempre cai nele. A
 * NATUREZA da fonte decide o caminho — o motor é o mesmo. `semBD:true` força só a via grátis.
 */
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { buscarViaBrightData, ErroBrightData } from '../../../api/_brightdata.js';

// VIA CURL (29/11, #474, LEJE): site que barra o Node pela IMPRESSÃO DIGITAL da conexão (TLS) e não pelo IP — o
// mesmo PC recebia 403 do `fetch` do Node com qualquer cabeçalho e 200 do curl, até sem cabeçalho. Só para fonte
// que pede (`cfg.curl`), só depois de o direto levar 403, e só onde o curl existe (runner residencial / WSL).
// Devolve { html } ou { html: null, motivo } — nunca lança.
// QUAL curl (29/11): no WSL do runner o curl do Linux (OpenSSL) também leva 403 da LEJE; o `curl.exe` do Windows
// (Schannel), chamado de dentro do WSL, recebe 200 — medido no mesmo PC, mesma URL. Prefere ele quando existe;
// `CURL_BIN` sobrescreve.
const CURL_WINDOWS = '/mnt/c/Windows/System32/curl.exe';
const binCurl = () => process.env.CURL_BIN || (existsSync(CURL_WINDOWS) ? CURL_WINDOWS : 'curl');
// Download BINÁRIO pelo mesmo curl (29/11, LEJE): o copiador de documentos (lib/leje-espelho.mjs) baixa PDF e levava o
// mesmo 403 do Node. Devolve { buf, status } ou { buf: null, motivo } — nunca lança.
export function baixarViaCurl(url, { referer = null, timeoutMs = 30000 } = {}) {
  return new Promise((ok) => {
    const args = ['-sS', '-L', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-A', UA, '-w', '\n__HTTP__%{http_code}'];
    if (referer) args.push('-e', referer);
    execFile(binCurl(), [...args, url], { maxBuffer: 40 * 1024 * 1024, encoding: 'buffer' }, (err, stdout) => {
      if (err) return ok({ buf: null, motivo: `curl: ${String(err.code || err.message).slice(0, 50)}` });
      const b = Buffer.from(stdout);
      const marca = b.lastIndexOf(Buffer.from('\n__HTTP__'));
      const status = marca >= 0 ? Number(b.subarray(marca + 9).toString()) || 0 : 0;
      const buf = marca >= 0 ? b.subarray(0, marca) : b;
      ok(status >= 200 && status < 300 ? { buf, status } : { buf: null, motivo: `curl HTTP ${status}` });
    });
  });
}

function viaCurl(url, timeoutMs = 30000) {
  return new Promise((ok) => {
    execFile(binCurl(), ['-sS', '-L', '--compressed', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-A', UA,
      '-H', 'Accept-Language: pt-BR,pt;q=0.9', '-w', '\n__HTTP__%{http_code}', url],
    { maxBuffer: 20 * 1024 * 1024, encoding: 'buffer' }, (err, stdout) => {
      if (err) return ok({ html: null, motivo: `curl: ${String(err.code || err.message).slice(0, 50)}` });
      // Mesmo decodificador do direto: site PHP antigo pode vir em latin-1.
      const txt = decodificarHtml(Buffer.from(stdout), '');
      const i = txt.lastIndexOf('\n__HTTP__');
      const status = Number(txt.slice(i + 9)) || 0;
      const corpo = i >= 0 ? txt.slice(0, i) : txt;
      if (status >= 200 && status < 300 && corpo && !ehChallenge(corpo)) return ok({ html: corpo });
      ok({ html: null, motivo: `curl HTTP ${status}` });
    });
  });
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
// 28/11: + o desafio em PORTUGUÊS ("<title>Um momento, por favor…</title>" que recarrega em 5 s). A NAKAKOGUE
// passou a servi-lo com HTTP 200 em 27/11 e o motor o leu como "site sem lote" (680 → 0, alarme de parser
// num leitor intacto). Pelo <title>, para um texto qualquer da página não virar falso positivo.
const ehChallenge = h => !h || /just a moment|challenge-platform|cf-chl|cf-mitigated|attention required|<title>[^<]{0,20}um momento, por favor/i.test(h.slice(0, 4000));

// Cria um motor de fetch ligado a um `proposito` (a chave de cota do Bright Data). Devolve a
// função de busca + um `estado` observável (semCota) que o runner lê para a saúde da fonte.
// VIA BANCO (29/09): a página buscada pelo SERVIDOR DO BANCO (pg_net, AWS) — grátis. UBERLANDIALEILOES
// dá 403 ao runner do GitHub e ao PC do dono, e 200 ao banco (14 leilões na home, medido). Dois
// passos porque o pg_net só dispara depois do commit (supabase/migrations/20260929_pagina_pelo_banco.sql).
// Desliga com MOTOR_VIA_BANCO=0. Devolve { html } ou { html: null, motivo } — nunca lança.
// `json: true` (10/10, Comprei): pede pela irmã `json_pedir` (Accept JSON + Origin do próprio destino
// para o gateway do Comprei) — a `pagina_pedir` manda Accept HTML e o gateway responde 403/406.
// Host que SÓ abre "pelado" pelo banco (09/12): a 1ª tentativa com cabeçalho de navegador leva 400 toda vez (IIS da
// plataforma Degrau) e cada página era baixada DUAS vezes pelo pg_net. Em 08/12 20–22h UTC foram 764 downloads
// repetidos de ~0,5 MB gravados no banco (instância Micro) — a janela em que a página pública abortou leituras.
// Aprendido na execução: 400 com cabeçalho + 200 sem → as próximas páginas do host vão direto à pelada.
const bancoSoPelada = new Set();
// ESPAÇAMENTO (09/12): cada página pelo banco é um download do pg_net (centenas de KB) gravado na instância Micro.
// Sem intervalo, o Leilão Eletrônico/Degrau pedia ~21 páginas/min (837 em 40 min, +578 repetidas) e a página pública
// abortava leituras em 8 s nessa janela. `MOTOR_BANCO_INTERVALO_MS` = tempo mínimo entre o INÍCIO de duas páginas
// pelo banco neste processo (as repetições de 5xx/pelada da mesma página não esperam de novo). 0 = sem freio (padrão).
const BANCO_INTERVALO_MS = Math.max(0, Number(process.env.MOTOR_BANCO_INTERVALO_MS) || 0);
let proximoBancoEm = 0;
async function esperarVezDoBanco() {
  if (!BANCO_INTERVALO_MS) return;
  const agora = Date.now();
  const espera = proximoBancoEm - agora;
  proximoBancoEm = Math.max(agora, proximoBancoEm) + BANCO_INTERVALO_MS;
  if (espera > 0) await new Promise((r) => setTimeout(r, espera));
}

export async function viaBanco(url, { json = false } = {}) {
  const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const KEY = process.env.SUPABASE_SERVICE_KEY;
  if (process.env.MOTOR_VIA_BANCO === '0') return { html: null, motivo: 'desligada' };
  if (!SB || !KEY) return { html: null, motivo: 'sem credencial do banco' };
  const rpc = async (fn, body) => {
    const r = await fetch(`${SB}/rest/v1/rpc/${fn}`, { method: 'POST', signal: AbortSignal.timeout(15000), headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`${fn} HTTP ${r.status}: ${(await r.text().catch(() => '')).slice(0, 80)}`);
    return r.json();
  };
  const pedir = async (fn) => {
    const id = await rpc(fn, { p_url: url });
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const [row] = await rpc('pagina_ler', { p_id: id });
      if (!row?.pronto) continue;
      if (row.status >= 200 && row.status < 300 && row.conteudo && !ehChallenge(row.conteudo)) return { html: row.conteudo };
      return { html: null, status: row.status, motivo: row.erro ? String(row.erro).slice(0, 60) : (row.status >= 200 && row.status < 300 ? 'challenge' : `HTTP ${row.status}`) };
    }
    return { html: null, motivo: 'sem resposta em 30s' };
  };
  await esperarVezDoBanco();
  let hostUrl = '';
  try { hostUrl = new URL(url).host; } catch { /* URL inválida: a própria pagina_pedir recusa com o motivo */ }
  try {
    if (!json && bancoSoPelada.has(hostUrl)) {
      const p = await pedir('pagina_pedir_pelada');
      if (p.html || p.status === 404 || p.status === 410) return p;
      bancoSoPelada.delete(hostUrl); // deixou de servir pelado: volta ao caminho completo abaixo
    }
    let r = await pedir(json ? 'json_pedir' : 'pagina_pedir');
    // 5xx do Cloudflare na frente do site (522 = a origem não respondeu a tempo; SILVALEILOES 24–26/10, intermitente:
    // o mesmo feed abre 200 horas antes e depois) é passageiro: UMA nova tentativa depois de 8 s antes de dar o
    // catálogo por fechado. 4xx é resposta do site e não se repete.
    if (!r.html && r.status >= 500 && r.status <= 599) {
      await new Promise((ok) => setTimeout(ok, 8000));
      const r2 = await pedir(json ? 'json_pedir' : 'pagina_pedir');
      r = r2.html ? r2 : { ...r2, motivo: `${r.motivo} · de novo em 8 s: ${r2.motivo}` };
    }
    // 22/10 (#292): IIS que dá 400 a UA de navegador abre sem cabeçalho — mesmo remédio do fetch direto.
    if (!r.html && r.status === 400 && !json) {
      const p = await pedir('pagina_pedir_pelada');
      if (p.html) bancoSoPelada.add(hostUrl);
      // `status` da 2ª tentativa SEGUE (26/10, #320): era descartado aqui, e o 404 do lote que o feed ainda lista e o
      // site já tirou (Degrau: Destak, Pulse, GF, KTZ) virava "falha do banco" — 2 seguidos pausavam o banco no host
      // e o resto da rodada morria sem tentativa (DESTAK: 245 de 249 "banco: em pausa", 0 gravados por 3 dias).
      return p.html ? p : { html: null, status: p.status, motivo: `${r.motivo} · sem cabeçalho: ${p.motivo}` };
    }
    return r;
  } catch (e) { return { html: null, motivo: String(e?.message || e).slice(0, 80) }; }
}

// CHARSET (05/10, NAKAKOGUE: `<meta charset=iso-8859-1>` com os DADOS em UTF-8). `r.text()` decodifica
// sempre como UTF-8 — site Latin-1 de verdade viraria "Im�veis" em silêncio. Mas página MISTA existe:
// a 1ª versão redecodificava a página inteira ao ver UM U+FFFD e transformou "Imóveis" em "ImÃ³veis"
// (60 de 60 lotes recusados no dry-run). Decide pelo MENOR estrago: U+FFFD no UTF-8 × mojibake
// ("Ã³", "Ã§") no windows-1252. Fonte que já vinha certa (sem U+FFFD) não muda um byte.
export function decodificarHtml(buf, contentType = '') {
  const utf8 = new TextDecoder('utf-8').decode(buf);
  const quebrasUtf8 = (utf8.match(/\uFFFD/g) || []).length;
  if (!quebrasUtf8) return utf8;
  const declarado = `${contentType} ${utf8.slice(0, 3000).match(/charset=["']?([\w-]+)/i)?.[1] || ''}`;
  if (!/iso-?8859-?1|latin-?1|windows-1252/i.test(declarado)) return utf8;
  const latin = new TextDecoder('windows-1252').decode(buf);
  const mojibake = (latin.match(/[ÃÂ][\u0080-\u00BF]/g) || []).length;
  return mojibake < quebrasUtf8 ? latin : utf8;
}
async function textoComCharset(r) {
  let buf;
  try { buf = await r.arrayBuffer(); } catch { return ''; } // padrao-ok: corpo ilegível = "corpo vazio", o chamador registra o motivo
  return decodificarHtml(buf, r.headers.get('content-type') || '');
}

export function criarMotorFetch(proposito, { curl = false } = {}) {
  const estado = { semCota: false };
  // DISJUNTOR POR HOST (revisão 29/09): sem memória, fonte que SEMPRE é Cloudflare (leilaobrasil,
  // emiliomatos) pagava ~20 s do direto + até 30 s do banco em CADA página antes do Bright Data —
  // risco de estourar o teto do job. Banco falhou 2× seguidas no host → pausa crescente nele; banco
  // funcionou e o direto falhou → pula o direto nele (exceto com o banco em pausa). Vale só nesta execução (o próximo run reaprende).
  const hostDe = (u) => { try { return new URL(u).host; } catch { return ''; } };
  const bancoFalhas = new Map();
  const diretoInutil = new Set();

  async function fetchFonte(url, { timeoutMs = 45000, semBD = false } = {}) {
    const host = hostDe(url);
    // 1) VIA GRÁTIS — fetch direto do runner (custo zero). Só aceita HTML que não seja challenge.
    // `porQueGratis` (27/09): o motivo da recusa era engolido e a saúde dizia só "sem nenhum
    // lote pronto" — LEJE e FREITAS falharam do PC do dono sem ninguém saber se foi 403,
    // challenge ou rede. Agora o motivo segue no `via` até o registro de saúde.
    let porQueGratis = null;
    const bancoPausado = (bancoFalhas.get(host)?.ate || 0) > Date.now();
    // 23/10 (LEILAOELETRONICO): o banco serviu o feed (direto marcado inútil), falhou 2× nas páginas e
    // foi desligado — sem caminho nenhum, 118 de 118 lotes "sem detalhe" em 4 s. Com o banco em pausa,
    // o direto volta a ser tentado.
    if (diretoInutil.has(host) && !bancoPausado) porQueGratis = 'direto pulado (banco serve este host)';
    else try {
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), 20000);
      let r = await fetch(url, { signal: c.signal, headers: { 'User-Agent': UA, 'Accept-Language': 'pt-BR,pt;q=0.9', Accept: 'text/html,application/xhtml+xml' } });
      // 22/10 (#292): servidores IIS (Baston, Nova Serrana, PW, Milan) respondem 400 a UA de navegador e abrem
      // sem cabeçalho nenhum — uma 2ª tentativa "pelada" antes de desistir do grátis.
      if (r.status === 400) r = await fetch(url, { signal: c.signal });
      clearTimeout(t);
      if (r.ok) {
        const html = await textoComCharset(r);
        if (html && !ehChallenge(html)) return { html, via: 'gratis' };
        porQueGratis = html ? 'challenge' : 'corpo vazio';
      } else porQueGratis = `HTTP ${r.status}`;
    } catch (e) { porQueGratis = `rede: ${String(e?.name === 'AbortError' ? 'timeout 20s' : e?.cause?.code || e?.message || e).slice(0, 60)}`; }
    if (curl && porQueGratis === 'HTTP 403') {
      const c = await viaCurl(url);
      if (c.html) return { html: c.html, via: 'curl' };
      porQueGratis = `${porQueGratis} · ${c.motivo}`;
    }

    // 1b) VIA BANCO — grátis, outro IP (AWS). Antes de gastar Bright Data.
    // Freio (23/10): 2 falhas seguidas → PAUSA no host (crescente, ver abaixo), depois tenta de novo (antes era
    // desligado pelo resto da rodada, e uma falha passageira do pg_net zerava a coleta da fonte).
    // Pausa curta (≤ 60 s) com o direto também recusado: ESPERA e tenta o banco — senão uma fonte rápida
    // queima todas as páginas dentro da janela (118 em 4 s). Pausa longa = o banco não serve este host.
    const restaPausa = (bancoFalhas.get(host)?.ate || 0) - Date.now();
    if (restaPausa > 0 && restaPausa <= 60000) await new Promise((r) => setTimeout(r, restaPausa));
    if (restaPausa > 60000) porQueGratis = `${porQueGratis} · banco: em pausa (falhas seguidas neste host)`;
    else {
      const banco = await viaBanco(url);
      if (banco.html) { bancoFalhas.delete(host); diretoInutil.add(host); return { html: banco.html, via: 'banco' }; }
      // 404/410 é RESPOSTA do site (o lote não existe mais), não falha do caminho: o banco funcionou. Contar
      // como falha pausava o banco depois de 2 lotes retirados seguidos, e com o direto barrado (403 no
      // runner) as 114 páginas seguintes do LEILAOELETRONICO morriam sem tentativa (23/10).
      if (banco.status === 404 || banco.status === 410) {
        bancoFalhas.delete(host);
        return { html: null, via: `inexistente (HTTP ${banco.status} pelo banco; direto: ${porQueGratis})` };
      }
      const f = bancoFalhas.get(host) || { n: 0, ate: 0, pausas: 0 };
      f.n += 1;
      // Pausa cresce a cada vez (1, 2, 4… até 15 min): host em que o banco nunca serve não paga 2
      // tentativas por minuto; falha passageira volta a tentar logo.
      if (f.n >= 2) { f.n = 0; f.pausas += 1; f.ate = Date.now() + Math.min(60000 * 2 ** (f.pausas - 1), 900000); }
      bancoFalhas.set(host, f);
      porQueGratis = `${porQueGratis} · banco: ${banco.motivo}`;
    }

    if (semBD) return { html: null, via: `sem-bd (grátis: ${porQueGratis})` };

    // 2) VIA BRIGHT DATA — passa Cloudflare, cobrado por chamada, respeita a cota do proposito.
    try {
      const bd = await buscarViaBrightData(url, { proposito, timeoutMs, exigirOk: false });
      if (!bd.ok) return { html: null, via: 'bloqueado' };
      return { html: await bd.text().catch(() => null), via: 'brightdata' };
    } catch (e) {
      if (e instanceof ErroBrightData) {
        if (e.semCota) estado.semCota = true;
        return { html: null, via: e.semCota ? 'sem-cota' : 'bloqueado', semCota: !!e.semCota };
      }
      throw e;
    }
  }

  return { fetchFonte, estado };
}
