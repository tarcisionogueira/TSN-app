/**
 * /api/catalogo-impressao-cron — IMPRESSÃO DIGITAL DO CATÁLOGO (pendência #501, 01/12).
 *
 * 1×/dia, ANTES do monitor-fontes-cron, abre a home de cada site com 5+ lotes ativos e grava em
 * `catalogo_impressao` o "esqueleto" da página (as 40 classes CSS mais frequentes) e quantos links
 * apontam para o caminho de lote que o acervo usa. O monitor lê `catalogo_mudanca_pendente()` e avisa
 * quando o layout troca ou os links de lote somem — ANTES de o scraper rodar e a fonte zerar.
 *
 * Custo zero: fetch simples, sem Bright Data nem Firecrawl (regra do dono de 22/10). Roda na região
 * gru1 (IP brasileiro). Não é coleta: uma página por site, a home, e nada é gravado em imoveis_leilao.
 * Medido em seco em 01/12 (PC): 270 hosts em 26–51 s, 260 respondem 200, ruído zero entre duas rodadas.
 */
export const config = { runtime: 'nodejs', maxDuration: 300 };

import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { isCronAuthorized } from './_auth.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const CONCORRENCIA = 12;
const TIMEOUT_MS = 12000;
const MAX_BYTES = 3_000_000;   // home de 3 MB já é anomalia; o resto não muda o esqueleto

// Classe "estável": fora hash de CSS-in-JS (css-1x2y, sc-AbCd, jsx-123, _3fGh) e utilitário com número.
const estavel = (t) => t.length >= 3 && t.length <= 40 && !/\d/.test(t) && !/^(css|sc|jsx|svelte|emotion|tw)-/.test(t) && !t.startsWith('_');

export function impressaoDoHtml(html, hostCru, prefixo) {
  const classes = new Map();
  for (const m of html.matchAll(/\bclass\s*=\s*["']([^"']{1,400})["']/gi))
    for (const t of m[1].split(/\s+/)) if (estavel(t)) classes.set(t, (classes.get(t) || 0) + 1);
  const esqueleto = [...classes].filter(([, n]) => n >= 3)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 40).map(([t]) => t).sort();
  const host = hostCru.replace(/^www\./, '');
  const vistos = new Set();
  if (prefixo) for (const m of html.matchAll(/\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
    let u;
    try { u = new URL(m[1], `https://${hostCru}/`); } catch { continue; }   // href malformado não é link de lote (a falha É a resposta)
    if (u.hostname.replace(/^www\./, '') !== host) continue;
    if (u.pathname.toLowerCase().startsWith(`/${prefixo}/`)) vistos.add(u.pathname);
  }
  return { links: vistos.size, esqueleto, hash: crypto.createHash('sha1').update(esqueleto.join(' ')).digest('hex').slice(0, 12) };
}

async function medir(h) {
  const base = { host: h.host, fontes: h.fontes, prefixo: h.prefixo };
  try {
    const r = await fetch(`https://${h.host_cru}/`, {
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'pt-BR,pt;q=0.9' },
      redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const html = (await r.text()).slice(0, MAX_BYTES);
    // Status ≠ 200 fica gravado SEM esqueleto: a comparação só olha 200 (acesso é assunto de outro monitor).
    if (r.status !== 200) return { ...base, status: r.status, bytes: html.length, erro: `HTTP ${r.status}` };
    return { ...base, status: 200, bytes: html.length, ...impressaoDoHtml(html, h.host_cru, h.prefixo) };
  } catch (e) {
    return { ...base, status: 0, erro: String(e?.cause?.code || e?.name || e?.message || e).slice(0, 120) };
  }
}

export const GET = handler;
export const POST = handler;
async function handler(req) {
  if (!isCronAuthorized(req)) return new Response('unauthorized', { status: 401 });
  if (!process.env.VITE_SUPABASE_URL || !process.env.SUPABASE_SERVICE_KEY) {
    return Response.json({ ok: false, erro: 'Supabase não configurado' }, { status: 500 });
  }
  const supabase = createClient(process.env.VITE_SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY);
  const t0 = Date.now();

  const { data: hosts, error: eHosts } = await supabase.rpc('catalogo_hosts_monitorados', { p_min: 5 });
  // Lista ilegível NÃO é "nada a medir": sem gravação, catalogo_mudanca_pendente() acusa `sem_medicao` em 36 h.
  if (eHosts) return Response.json({ ok: false, erro: `catalogo_hosts_monitorados: ${eHosts.message}` }, { status: 500 });
  if (!hosts?.length) return Response.json({ ok: false, erro: 'nenhum host com 5+ lotes ativos — acervo vazio?' }, { status: 500 });

  const fila = [...hosts];
  const linhas = [];
  await Promise.all(Array.from({ length: CONCORRENCIA }, async () => {
    while (fila.length && Date.now() - t0 < 240_000) linhas.push(await medir(fila.shift()));
  }));

  const dia = new Date().toISOString().slice(0, 10);
  const agora = new Date().toISOString();
  let gravadas = 0;
  const errosGravacao = [];
  for (let i = 0; i < linhas.length; i += 100) {
    const fatia = linhas.slice(i, i + 100).map((l) => ({ ...l, dia, medido_em: agora }));
    const { data, error } = await supabase.from('catalogo_impressao').upsert(fatia, { onConflict: 'host,dia' }).select('host');
    if (error) errosGravacao.push(error.message); else gravadas += data?.length || 0;
  }

  const porStatus = {};
  for (const l of linhas) porStatus[l.status || 'sem resposta'] = (porStatus[l.status || 'sem resposta'] || 0) + 1;
  const resumo = { ok: !errosGravacao.length && gravadas > 0, hosts: hosts.length, medidos: linhas.length, gravadas,
    nao_medidos_por_tempo: fila.length, por_status: porStatus, ms: Date.now() - t0, erros_gravacao: errosGravacao.slice(0, 3) };
  console.log('[catalogo-impressao]', JSON.stringify(resumo));
  return Response.json(resumo, { status: resumo.ok ? 200 : 500 });
}
