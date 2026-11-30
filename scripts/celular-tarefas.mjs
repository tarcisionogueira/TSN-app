#!/usr/bin/env node
/**
 * EXECUTOR DA FILA DO CELULAR (30/11, pedido do dono: "trabalhar sem o PC ligado").
 *
 * Roda no Termux a cada 5 min (crontab, com flock). Pega UMA tarefa de `celular_tarefas` (RPC celular_tarefa_pegar,
 * com trava), executa e grava saída e código de saída.
 *
 * SEGURANÇA — A LISTA FECHADA MORA AQUI, NO APARELHO. O banco diz só QUAL comando (`comando`) e uns poucos
 * parâmetros (`args`); o que cada comando faz está escrito abaixo e cada parâmetro passa por uma regra estrita.
 * Nada vira shell: `spawn` com vetor de argumentos. Comando fora da lista → 'recusada', sem executar.
 * Quem consegue escrever na fila (service key) já tem o banco inteiro; o que esta lista impede é que isso vire
 * também controle do aparelho.
 *
 * Para incluir um comando novo: edite LISTA, commit, e peça a tarefa `atualizar` (git pull) — o aparelho só
 * passa a aceitar depois de puxar o código.
 */
import './lib/env-runner.mjs';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
const MAX_SAIDA = 20000;
const MIN = 60000;

const intEntre = (v, a, b) => { const n = Number(v); return Number.isInteger(n) && n >= a && n <= b ? n : null; };

// comando → (args) => { argv, env?, timeoutMs } | { erro }
export const LISTA = {
  // Diagnóstico do aparelho: agendador, disco, rede, versão do código, fim do log do runner.
  status: () => ({ argv: ['bash', '-c', [
    'echo "host: $(hostname 2>/dev/null)"; uptime',
    'echo "crond: $(pgrep -x crond >/dev/null && echo rodando || echo PARADO)"',
    'crontab -l 2>/dev/null', 'df -h ~ | tail -1', 'git -C "$RAIZ" log -1 --format="%h %ci %s"',
    'echo "--- fim do log do runner"; tail -n 40 ~/bidpro-runner.log 2>/dev/null',
  ].join('; ')], env: { RAIZ }, timeoutMs: 1 * MIN }),

  // Puxa o código novo (é assim que um comando novo desta lista chega ao aparelho).
  atualizar: () => ({ argv: ['git', '-C', RAIZ, 'pull', '--ff-only'], timeoutMs: 3 * MIN }),

  // Rodada do runner do celular, fora do horário. `so`: lista de fontes (ex.: "RJ,PECINI").
  runner: (a) => {
    if (a.so != null && !/^[A-Z0-9_]{2,30}(,[A-Z0-9_]{2,30}){0,9}$/.test(String(a.so))) return { erro: 'args.so inválido' };
    return { argv: ['bash', join(RAIZ, 'scripts/runner-celular.sh')], env: a.so ? { RUNNER_SO: String(a.so) } : {}, timeoutMs: 120 * MIN };
  },

  // Um teste de scripts/testes (ex.: {"nome":"precisa-navegador"}).
  teste: (a) => {
    const nome = String(a.nome || '');
    if (!/^[a-z0-9-]{3,80}$/.test(nome)) return { erro: 'args.nome inválido' };
    const arq = join(RAIZ, 'scripts/testes', `${nome}.mjs`);
    if (!existsSync(arq)) return { erro: `teste inexistente: ${nome}` };
    return { argv: ['node', arq], timeoutMs: 20 * MIN };
  },

  // Cidade/UF lida dos documentos guardados (#371). Seco por padrão; {"aplicar":true} grava.
  'backfill-local': (a) => {
    const limite = a.limite == null ? 400 : intEntre(a.limite, 1, 400);
    if (limite == null) return { erro: 'args.limite deve ser inteiro de 1 a 400' };
    return { argv: ['node', join(RAIZ, 'scripts/backfill-local-documento.mjs')],
      env: { APLICAR: a.aplicar === true ? '1' : '0', LIMITE: String(limite) }, timeoutMs: 40 * MIN };
  },
};

async function rpc(nome, corpo) {
  const r = await fetch(`${SB}/rest/v1/rpc/${nome}`, { method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
  if (!r.ok) throw new Error(`${nome} HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
async function concluir(id, campos) {
  const r = await fetch(`${SB}/rest/v1/celular_tarefas?id=eq.${id}`, { method: 'PATCH',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify({ ...campos, concluido_em: new Date().toISOString() }) });
  const linhas = r.ok ? await r.json().catch(() => []) : [];
  if (linhas.length !== 1) throw new Error(`desfecho da tarefa ${id} não gravou (HTTP ${r.status})`);
}

function executar({ argv, env = {}, timeoutMs }) {
  return new Promise((resolve) => {
    let saida = '';
    const add = (b) => { saida += b.toString(); if (saida.length > MAX_SAIDA * 2) saida = saida.slice(-MAX_SAIDA); };
    const p = spawn(argv[0], argv.slice(1), { cwd: RAIZ, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    const t = setTimeout(() => { add(`\n[tempo esgotado: ${Math.round(timeoutMs / MIN)} min]`); p.kill('SIGTERM'); }, timeoutMs);
    p.stdout.on('data', add); p.stderr.on('data', add);
    p.on('error', (e) => { clearTimeout(t); resolve({ codigo: 127, saida: `${saida}\n[não iniciou: ${e.message}]` }); });
    p.on('close', (codigo) => { clearTimeout(t); resolve({ codigo: codigo ?? 1, saida }); });
  });
}

async function main() {
  if (!SB || !KEY) { console.error('Faltam VITE_SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(2); }
  const host = (() => { try { return hostname(); } catch { return 'celular'; } })();
  const [tarefa] = await rpc('celular_tarefa_pegar', { p_host: `${host}/celular` });
  if (!tarefa) return;                                   // fila vazia: silêncio, é o caso comum
  const montar = LISTA[tarefa.comando];
  const plano = montar ? montar(tarefa.args || {}) : { erro: `comando fora da lista: ${tarefa.comando}` };
  if (plano.erro) {
    console.log(`[celular-tarefas] ${tarefa.id} recusada: ${plano.erro}`);
    await concluir(tarefa.id, { status: 'recusada', saida: plano.erro, codigo_saida: null });
    return;
  }
  console.log(`[celular-tarefas] ${tarefa.id} ${tarefa.comando} iniciou`);
  const { codigo, saida } = await executar(plano);
  await concluir(tarefa.id, { status: codigo === 0 ? 'concluida' : 'falha', codigo_saida: codigo, saida: saida.slice(-MAX_SAIDA) });
  console.log(`[celular-tarefas] ${tarefa.id} ${tarefa.comando} terminou (código ${codigo})`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error('[celular-tarefas] falhou:', e?.message || e); process.exit(1); });
}
