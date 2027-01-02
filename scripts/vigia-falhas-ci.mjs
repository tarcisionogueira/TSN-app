#!/usr/bin/env node
// VIGIA DAS ROTINAS DO GITHUB (01/01/2027, dono): o GitHub mandava um e-mail por execução com falha (50+ por dia) e foi
// desligado. Quem conta agora é a central de alertas: 2x/dia, antes do health-check, cada rotina da `main` cuja ÚLTIMA
// execução falhou vira UM alerta, que entra no resumo. Falha que já foi corrigida não aparece.
// Fica de fora: rotina que já avisa sozinha (notify-scraper no .yml), recon/debug/teste manual e ramo de trabalho.
// Uso: GITHUB_TOKEN, GITHUB_REPOSITORY, CRON_SECRET, APP_BASE_URL. `--seco` só lista.
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const RUINS = new Set(['failure', 'timed_out', 'startup_failure', 'cancelled']);
const DIAGNOSTICO = /^(_temp|recon-|debug-|diag|teste-|testar-|test-|explorar-|cron-manual)/;

/** Última execução concluída de cada rotina; devolve só as que terminaram mal e ninguém avisou. */
export function rotinasFalhando(runs, jaAvisa = () => false) {
  const ultima = new Map();
  for (const r of runs) {
    if (r.status !== 'completed' || r.conclusion === 'skipped') continue;
    // Cancelado fora da agenda é alguém (ou a fila de concorrência) parando de propósito; na agenda costuma ser timeout.
    if (r.conclusion === 'cancelled' && r.event !== 'schedule') continue;
    const atual = ultima.get(r.path);
    if (!atual || Date.parse(r.created_at) > Date.parse(atual.created_at)) ultima.set(r.path, r);
  }
  return [...ultima.values()].filter((r) => {
    const arquivo = String(r.path).split('@')[0].split('/').pop();
    return RUINS.has(r.conclusion) && !DIAGNOSTICO.test(arquivo) && !jaAvisa(arquivo);
  });
}

async function lerRuns(repo, token, horas) {
  const desde = new Date(Date.now() - horas * 3600000).toISOString();
  const runs = [];
  for (let p = 1; p <= 10; p++) {
    const r = await fetch(`https://api.github.com/repos/${repo}/actions/runs?branch=main&created=%3E%3D${desde}&per_page=100&page=${p}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw new Error(`GitHub HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const { workflow_runs: lote } = await r.json();
    if (!Array.isArray(lote)) throw new Error('GitHub respondeu sem workflow_runs');
    runs.push(...lote);
    if (lote.length < 100) break;
  }
  return runs;
}

async function main() {
  const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repo, CRON_SECRET, APP_BASE_URL } = process.env;
  const seco = process.argv.includes('--seco');
  if (!token || !repo || (!seco && !CRON_SECRET)) throw new Error('Faltam GITHUB_TOKEN, GITHUB_REPOSITORY ou CRON_SECRET');
  const avisaSozinha = (arquivo) => {
    const f = new URL(`../.github/workflows/${arquivo}`, import.meta.url);
    return existsSync(f) && readFileSync(f, 'utf8').includes('notify-scraper');
  };
  const runs = await lerRuns(repo, token, 26);
  const ruins = rotinasFalhando(runs, avisaSozinha);
  console.log(`${runs.length} execuções na main em 26 h · ${ruins.length} rotina(s) com a última execução falhando`);
  let naoEntregues = 0;
  for (const r of ruins) {
    console.log(`- ${r.name} · ${r.conclusion} · ${r.html_url}`);
    if (seco) continue;
    try {
      const resp = await fetch(`${APP_BASE_URL || 'https://bidprobrasil.com.br'}/api/notify-scraper`, {
        method: 'POST', signal: AbortSignal.timeout(20000),
        headers: { 'x-cron-secret': CRON_SECRET, 'Content-Type': 'application/json' },
        body: JSON.stringify({ tipo: r.name, etapa: r.conclusion, run_id: String(r.id), run_url: r.html_url, mensagem: `Última execução na main falhou (${r.created_at}).` }),
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    } catch (e) { naoEntregues++; console.error(`  não entregue: ${e?.message || e}`); }
  }
  if (naoEntregues) throw new Error(`${naoEntregues} alerta(s) não entregue(s)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e?.message || e); process.exit(1); });
}
