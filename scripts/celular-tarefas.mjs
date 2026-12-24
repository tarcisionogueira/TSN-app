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
import { drenarMatriculasCef } from './matricula-cef-residencial.mjs';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const SB = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
const MAX_SAIDA = 20000;
const MIN = 60000;

const intEntre = (v, a, b) => { const n = Number(v); return Number.isInteger(n) && n >= a && n <= b ? n : null; };

// Executável do Chromium do Termux, quando o ambiente do cron não trouxer PUPPETEER_EXECUTABLE_PATH.
const chromiumDoTermux = () => {
  if (process.env.PUPPETEER_EXECUTABLE_PATH) return {};
  const exe = ['/data/data/com.termux/files/usr/bin/chromium-browser', '/data/data/com.termux/files/usr/bin/chromium'].find((f) => existsSync(f));
  return exe ? { PUPPETEER_EXECUTABLE_PATH: exe } : {};
};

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

  // Dependências Python da lista FIXA scripts/requirements-celular.txt (30/11: o VLANCE falhou sem `requests`).
  'deps-python': () => ({ argv: ['python3', '-m', 'pip', 'install', '-r', join(RAIZ, 'scripts/requirements-celular.txt')], timeoutMs: 10 * MIN }),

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

  // Coletor em SIMULAÇÃO (lê e não grava), para medir se a fonte roda no celular antes de passá-la ao runner dele.
  // Só fontes com modo seco de verdade; VENDASGOV não tem (o coletor sempre grava) e fica de fora.
  'coleta-seco': (a) => {
    const max = a.max == null ? 20 : intEntre(a.max, 1, 100);
    if (max == null) return { erro: 'args.max deve ser inteiro de 1 a 100' };
    // 30/11 (noite): + as fontes do runner do PC candidatas a passar ao celular. Todas com o modo seco do próprio coletor
    // (*_DRYRUN=1, que já é o padrão deles). SOLEON numa amostra de 3 tenants — o cluster inteiro leva horas.
    const SECO = {
      HASTA: { arq: 'scripts/scraper-hasta.mjs', env: { HASTA_DRYRUN: '1', HASTA_MAX_LOTES: String(max) } },
      PW: { arq: 'scripts/scraper-pecini.mjs', env: { PECINI_TENANT: 'PW', PECINI_HEADLESS: '1', PECINI_DRYRUN: '1', PECINI_MAX_LOTES: String(max) } },
      SOLEON: { arq: 'scripts/scraper-soleon.mjs', env: { SOLEON_NO_BD: '1', SOLEON_DRYRUN: '1', SOLEON_MAX_LOTES: String(max), SOLEON_TENANTS: 'CALIL,VEGAS,LANCESE' } },
      SOLEON_VEICULOS: { arq: 'scripts/scraper-soleon.mjs', env: { SOLEON_VEICULOS: '1', SOLEON_NO_BD: '1', SOLEON_DRYRUN: '1', SOLEON_VEIC_MAX_LOTES: String(max), SOLEON_TENANTS: 'LANCEJA' } },
      ARNALDO: { arq: 'scripts/scraper-arnaldo.mjs', env: { ARNALDO_DRYRUN: '1' } },
      GLOBOLEILOES: { arq: 'scripts/scraper-globo.mjs', env: { GLOBO_DRYRUN: '1' } },
      SEUIMOVELBB: { arq: 'scripts/scraper-seuimovelbb.mjs', env: { SEUIMOVELBB_DRYRUN: '1', SEUIMOVELBB_MAX_LOTES: String(max) } },
      LEJE: { arq: 'scripts/scraper-leje.mjs', env: { LEJE_DRYRUN: '1' } },
      BAYIT: { arq: 'scripts/scraper-bayit.mjs', env: { BAYIT_NO_BD: '1', BAYIT_DRYRUN: '1' } },
      DEGRAU_RESIDENCIAL: { arq: 'scripts/scraper-leilaoeletronico.mjs', env: { LEILAOELETRONICO_TENANTS: 'leilaonet,positivo', LEILAOELETRONICO_DRYRUN: '1' } },
      UBERLANDIALEILOES: { arq: 'scripts/scraper-leiloar.mjs', env: { LEILOAR_DRYRUN: '1' } },
      VLANCE: { py: 'scripts/scraper_vlance.py', env: { VLANCE_NO_BD: '1' } },   // sem --supabase = não grava
    }[String(a.fonte || '')];
    if (!SECO) return { erro: 'args.fonte fora da lista de simulação' };
    if (SECO.py) return { argv: ['python3', join(RAIZ, SECO.py), '--ignorar-robots'], env: SECO.env, timeoutMs: 40 * MIN };
    return { argv: ['node', join(RAIZ, SECO.arq)], env: SECO.env, timeoutMs: 40 * MIN };
  },

  // Documentos bloqueados pelo anti-bot, pelo IP de casa e SEM Bright Data (02/12). Grava de verdade (é o desfecho
  // certo: PDF guardado); `lote` pequeno serve de medição antes de a rodada diária assumir.
  'docs-residencial': (a) => {
    const lote = a.lote == null ? 10 : intEntre(a.lote, 1, 100);
    if (lote == null) return { erro: 'args.lote deve ser inteiro de 1 a 100' };
    return { argv: ['node', join(RAIZ, 'scripts/captura-documentos.mjs')],
      env: { DOCS_RESIDENCIAL: '1', DOCS_LOTE: String(lote), DOCS_MAX_MIN: '25' }, timeoutMs: 35 * MIN };
  },

  // CAIXA (17/12, dono: "pode usar o celular para ter acesso"). UMA requisição simples à lista nacional, do IP de
  // casa, SEM seguir redirecionamento e SEM navegador: se a Caixa responder o CSV, ele vai para a pasta Download do
  // aparelho e o runner importa; se responder o desafio do antirrobô (302 para perfdrive), PARA e conta — não
  // tentamos resolver o desafio (decisão de 30/11). Também mostra o que já está na pasta Download para importar.
  'cef-sonda': () => ({ argv: ['bash', '-c', [
    'd="$HOME/storage/downloads"; [ -d "$d" ] || { echo "sem acesso à pasta Download: rode termux-setup-storage uma vez"; d="$HOME"; }',
    'echo "--- CSVs da Caixa já na pasta:"; ls -la "$d"/[Ll]ista_imoveis_*.csv 2>/dev/null || echo "(nenhum)"',
    't="$(mktemp)"; r=$(curl -sS -o "$t" -w "%{http_code} %{redirect_url}" --max-time 60 -A "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" https://venda-imoveis.caixa.gov.br/listaweb/Lista_imoveis_geral.csv)',
    'echo "--- resposta da Caixa: $r ($(wc -c < "$t") bytes)"',
    'if [ "${r%% *}" = 200 ] && head -c 4000 "$t" | grep -q ";"; then cp "$t" "$d/Lista_imoveis_geral.csv" && echo "CSV salvo em $d — o runner importa na próxima rodada"; else echo "não veio o CSV (antirrobô ou erro) — nada foi importado"; fi',
    'rm -f "$t"',
  ].join('; ')], timeoutMs: 3 * MIN }),

  // Importa AGORA o CSV da Caixa que estiver na pasta Download do aparelho (o mais novo), sem esperar a rodada.
  'cef-importar': () => ({ argv: ['bash', '-c', [
    'd="$HOME/storage/downloads"; t="$(mktemp -d)"',
    'f=$(ls -t "$d"/[Ll]ista_imoveis_*.csv 2>/dev/null | head -1); [ -n "$f" ] || { echo "nenhum CSV da Caixa na pasta Download"; exit 2; }',
    'cp "$f" "$t"/ && echo "importando $(basename "$f") ($(wc -c < "$f") bytes)"',
    'CEF_CSV_DIR="$t" node scripts/scraper.js; c=$?; rm -rf "$t"; [ $c = 0 ] && touch "$HOME/.bidpro-cef-csv.marca"; exit $c',
  ].join('; ')], timeoutMs: 40 * MIN }),

  // Cidade/UF lida dos documentos guardados (#371). Seco por padrão; {"aplicar":true} grava.
  'backfill-local': (a) => {
    const limite = a.limite == null ? 400 : intEntre(a.limite, 1, 400);
    if (limite == null) return { erro: 'args.limite deve ser inteiro de 1 a 400' };
    return { argv: ['node', join(RAIZ, 'scripts/backfill-local-documento.mjs')],
      env: { APLICAR: a.aplicar === true ? '1' : '0', LIMITE: String(limite) }, timeoutMs: 40 * MIN };
  },

  // #391 (19/12): "sem lance" antigos da plataforma Leilão Eletrônico (Franco, Sublime...). A API GetRealTime recusa
  // servidor (403 na Vercel); do aparelho é grátis. Seco por padrão; `aplicar: true` corrige só vendido/cancelado.
  'reapurar-tenants': (a) => ({ argv: ['node', join(RAIZ, 'scripts/reapurar-tenants-realtime.mjs'), ...(a.aplicar === true ? ['--aplicar'] : [])], timeoutMs: 15 * MIN }),

  // CAIXA, datas/edital/2ª praça (#605, 17/12): a página detalhe-imovel.asp barra o GitHub e o banco (403 Radware), e o
  // CSV nacional já vem do celular sem desafio. Mesmo coletor do GitHub, no navegador do aparelho, devagar (conc 1).
  // Se a Caixa responder o desafio, o disjuntor de 40 erros seguidos para — não tentamos resolver o desafio.
  'cef-datas': (a) => {
    const limite = a.limite == null ? 20 : intEntre(a.limite, 1, 600);
    if (limite == null) return { erro: 'args.limite deve ser inteiro de 1 a 600' };
    return { argv: ['node', join(RAIZ, 'scripts/enriquecer-datas-cef.mjs')],
      env: { CEF_DATAS_LIMITE: String(limite), CEF_DATAS_CONC: '1', ...chromiumDoTermux() }, timeoutMs: 80 * MIN };
  },

  // 17/12: o `status` mostrou carga 13 constante e a rodada das 15h saindo com "já há um runner em execução" —
  // sem como ver QUEM estava preso. Estes três só leem ou param o que é NOSSO (runner/coletores do repositório).
  processos: () => ({ argv: ['bash', '-c',
    'ps -eo pid,etime,pcpu,rss,args 2>/dev/null | grep -E "node|chrom|python|runner-|curl" | grep -v grep | cut -c1-220'],
  timeoutMs: 1 * MIN }),

  // Linhas do log do runner que citam uma fonte/palavra (ex.: {"padrao":"SOLEON"}), as 60 últimas.
  'log-busca': (a) => {
    const padrao = String(a.padrao || '');
    if (!/^[A-Za-z0-9_]{2,30}$/.test(padrao)) return { erro: 'args.padrao inválido (letras, números e _)' };
    return { argv: ['bash', '-c', 'grep -h -n -i -- "$P" ~/bidpro-runner.log ~/bidpro-tarefas.log | tail -n 60'], env: { P: padrao }, timeoutMs: 1 * MIN };
  },

  // Para uma rodada presa: o runner e os coletores do repositório (nunca outro processo do aparelho).
  'parar-runner': () => ({ argv: ['bash', '-c', [
    'pkill -f "scripts/runner-(celular|residencial).sh" && echo "runner parado" || echo "nenhum runner rodando"',
    'pkill -f "tsn-app/scripts/(scraper|captura-documentos)" && echo "coletores parados" || echo "nenhum coletor rodando"',
    'sleep 2; ps -eo pid,etime,args | grep -E "tsn-app/scripts" | grep -v grep | cut -c1-200 || true',
  ].join('; ')], timeoutMs: 1 * MIN }),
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

// LOGS NÃO CRESCEM SEM FIM (30/11): acima de 5 MB, fica só o fim (as últimas ~3.000 linhas). Roda a cada execução,
// custa um `stat` quando está tudo bem.
export function aparar(arquivo, { limite = 5 * 1024 * 1024, manter = 3000 } = {}) {
  try {
    if (!existsSync(arquivo) || statSync(arquivo).size <= limite) return false;
    const linhas = readFileSync(arquivo, 'utf8').split('\n');
    writeFileSync(arquivo, `[aparado em ${new Date().toISOString()} — mantidas as últimas ${manter} linhas]\n${linhas.slice(-manter).join('\n')}`);
    return true;
  } catch (e) { console.warn(`[celular-tarefas] não aparei ${arquivo}: ${e.message}`); return false; }
}

async function main() {
  if (!SB || !KEY) { console.error('Faltam VITE_SUPABASE_URL / SUPABASE_SERVICE_KEY'); process.exit(2); }
  const host = (() => { try { return hostname(); } catch { return 'celular'; } })();
  for (const f of ['bidpro-runner.log', 'bidpro-tarefas.log']) aparar(join(homedir(), f));
  // PULSO DO APARELHO (30/11): a cada execução, com ou sem tarefa. É o que o health-check vigia ("Celular (Termux) —
  // sinal de vida"). Falha aqui não impede a tarefa — mas deixa rastro.
  try { await rpc('registrar_heartbeat', { p_chave: 'celular_vivo', p_detalhe: `${host} · ${new Date().toISOString()}` }); }
  catch (e) { console.warn('[celular-tarefas] sinal de vida não gravou:', e.message); }
  // MATRÍCULAS DA CAIXA (23/12): a Caixa só entrega o PDF a IP de casa. Fila vazia = uma consulta e segue.
  // O desfecho vai para o banco: falha que só existe no log do aparelho ninguém vê.
  let rastro = null;
  try { const m = await drenarMatriculasCef(); if (m.fila) rastro = JSON.stringify(m); }
  catch (e) { rastro = `FALHOU: ${e.message}${e.cause?.message ? ` (${e.cause.message})` : ''}`; }
  if (rastro) {
    console.log('[matricula-cef]', rastro);
    try { await rpc('registrar_heartbeat', { p_chave: 'celular_matricula_cef', p_detalhe: rastro.slice(0, 400) }); }
    catch (e) { console.warn('[matricula-cef] rastro não gravou:', e.message); }
  }
  // EMENDA TAREFAS (30/11): uma por rodada deixava uma fila de 10 simulações com ~1 h de espera. Segue pegando enquanto
  // houver fila e a rodada tiver começado há menos de 3 min — a tarefa longa termina, e a próxima fica para o próximo
  // disparo (o flock do cron impede duas execuções juntas).
  const inicio = Date.now();
  while (Date.now() - inicio < 3 * MIN) {
    const [tarefa] = await rpc('celular_tarefa_pegar', { p_host: `${host}/celular` });
    if (!tarefa) return;                                   // fila vazia: silêncio, é o caso comum
    const montar = LISTA[tarefa.comando];
    const plano = montar ? montar(tarefa.args || {}) : { erro: `comando fora da lista: ${tarefa.comando}` };
    if (plano.erro) {
      console.log(`[celular-tarefas] ${tarefa.id} recusada: ${plano.erro}`);
      await concluir(tarefa.id, { status: 'recusada', saida: plano.erro, codigo_saida: null });
      continue;
    }
    console.log(`[celular-tarefas] ${tarefa.id} ${tarefa.comando} iniciou`);
    const { codigo, saida } = await executar(plano);
    await concluir(tarefa.id, { status: codigo === 0 ? 'concluida' : 'falha', codigo_saida: codigo, saida: saida.slice(-MAX_SAIDA) });
    console.log(`[celular-tarefas] ${tarefa.id} ${tarefa.comando} terminou (código ${codigo})`);
    // Depois de `atualizar`, a LISTA em memória é a velha: um comando novo pedido logo atrás seria recusado. Encerra a
    // rodada; o próximo disparo do cron já sobe com o código novo.
    if (tarefa.comando === 'atualizar') return;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { console.error('[celular-tarefas] falhou:', e?.message || e); process.exit(1); });
}
