#!/usr/bin/env bash
# Runner RESIDENCIAL — roda os scrapers de leiloeiro de um IP RESIDENCIAL (grátis, sem Bright Data).
# Muitos sites bloqueiam só IP de datacenter (CI/Vercel) → de casa o navegador/fetch funciona.
#
# ANTI-BLOQUEIO (concorrência de um mesmo IP): 3 camadas —
#   1) SEQUENCIAL: uma fonte por vez (nunca vários sites ao mesmo tempo pelo mesmo IP);
#   2) flock: trava de instância única (a mesma máquina não roda dois runners em paralelo);
#   3) gate no banco (coleta_cliente_claim/concluir): 2x/semana por fonte + trava de 15 min +
#      coordenação ENTRE MÁQUINAS (duas máquinas/staff nunca raspam a mesma fonte ao mesmo tempo).
#
# Setup e roadmap: docs/RUNNER_RESIDENCIAL.md.
#
# CADÊNCIA — agendar DIARIAMENTE (decisão do dono, 29/08). E rodar todo dia NÃO significa
# raspar todo leiloeiro todo dia: o gate `rodar()` continua segurando cada fonte em 72 h, então
# os scrapers seguem 2x/semana e a rodada diária sai barata. Quem aproveita o dia a dia são os
# passos que NÃO passam pelo gate — o radar de editais (o DJEN publica todo dia; é isso que
# tira o radar do Bright Data) e a triagem dos bloqueados.
set -uo pipefail
# Caminho ABSOLUTO de mim mesmo, capturado ANTES do cd — o re-exec da auto-atualização
# depende dele, e depois do cd um "$0" relativo pode não resolver mais.
_SELF="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
cd "$(dirname "$0")/.." || exit 1
[ -f "$HOME/.bidpro-runner.env" ] && { set -a; . "$HOME/.bidpro-runner.env"; set +a; }

if [ -z "${SUPABASE_SERVICE_KEY:-}" ] || [ -z "${VITE_SUPABASE_URL:-}" ]; then
  echo "[$(date)] ERRO: defina VITE_SUPABASE_URL e SUPABASE_SERVICE_KEY em ~/.bidpro-runner.env" >&2
  exit 1
fi

# ─── INTERPRETADORES NO PATH (29/08, ao entrar no cron) ──────────────────────────────────────
# O cron NÃO herda o PATH do seu shell: ele roda com algo como /usr/bin:/bin. Node instalado por
# nvm/fnm/asdf vive em ~/.nvm/versions/... e **desaparece** ali dentro.
#
# Por que isto é um `exit` e não um aviso: sem `node`, o `rodar()` abaixo falha logo no
# `coleta-gate.mjs claim`, o `if` dá falso e a fonte é **PULADA EM SILÊNCIO**. O runner
# terminaria "sem erros", com zero coleta, exatamente como o RJ que saía com exit 0 em 0,6 s por
# 12 dias. Rodada que não roda tem que gritar.
for _bin in node python3; do
  command -v "$_bin" >/dev/null 2>&1 || {
    echo "[$(date)] ERRO: '$_bin' não está no PATH ($PATH)." >&2
    echo "  No cron o PATH é mínimo. Rode 'which $_bin' no seu shell e ponha o diretório na" >&2
    echo "  linha PATH=... do crontab, ou exporte PATH no ~/.bidpro-runner.env." >&2
    exit 1
  }
done

# (2) Trava de INSTÂNCIA ÚNICA na máquina: se já há um runner rodando, sai sem duplicar.
exec 9>"$HOME/.bidpro-runner.lock"
if command -v flock >/dev/null 2>&1; then
  flock -n 9 || { echo "[$(date)] já há um runner em execução nesta máquina — saindo."; exit 0; }
fi

# ─── ESPERA A REDE ANTES DE COMEÇAR (29/11) ─────────────────────────────────────────────────
# Defeito real, medido no log do dono: o notebook ficou SUSPENSO de 25/11 16:59 a 28/11 22:00 e,
# ao acordar, a tarefa do Agendador disparou o runner ANTES de o WSL ter DNS. Resultado: `git pull`
# com "Could not resolve host", carimbo de início com timeout e `[gate] erro: fetch failed` nas
# primeiras fontes — cada uma PULADA em silêncio, porque gate que não responde = fonte pulada.
# Até 10 min de espera; sem rede depois disso, sai com erro (o runner-se-atrasado.sh tenta de novo
# em 30 min) em vez de fingir uma rodada.
_host_sb="$(printf '%s' "$VITE_SUPABASE_URL" | sed -E 's#^https?://([^/]+).*#\1#')"
_esperou=0
# Termux (celular, #536) não tem `getent`: lá a resolução é conferida pelo próprio node.
_resolve() {
  if command -v getent >/dev/null 2>&1; then getent hosts "$1" >/dev/null 2>&1
  else node -e "require('dns').lookup(process.argv[1], (e) => process.exit(e ? 1 : 0))" "$1" >/dev/null 2>&1; fi
}
until _resolve "$_host_sb" && _resolve github.com; do
  if [ "$_esperou" -ge 600 ]; then
    echo "[$(date)] ERRO: sem DNS para $_host_sb/github.com após 10 min — saindo sem rodar (o recuperador tenta de novo)." >&2
    exit 1
  fi
  [ "$_esperou" = "0" ] && echo "[$(date)] rede ainda não respondeu (DNS) — esperando até 10 min…"
  sleep 15; _esperou=$(( _esperou + 15 ))
done
[ "$_esperou" -gt 0 ] && echo "[$(date)] rede ok após ${_esperou}s"

# ─── AUTO-ATUALIZAÇÃO (11/08) ────────────────────────────────────────────────
# O runner roda de um clone LOCAL na máquina de casa, então correção feita no repositório só
# chegava aqui quando alguém lembrava de dar `git pull`. Foi assim que o `RJ_DRYRUN=0` ficou
# corrigido no repo e o RJ continuou rodando em dry-run em casa — o pior tipo de pendência,
# porque some da vista de quem corrigiu.
#
# `--ff-only`: só avança se for avanço limpo. Se a cópia local tiver alteração manual, o pull
# falha e o runner segue com o que tem — nunca sobrescreve trabalho local nem para a coleta
# por causa de git. E registra a versão que está rodando, para "está atualizado?" virar dado
# em vez de suposição.
# ⚠️ E O PULL PRECISA REINICIAR O RUNNER (29/08) — defeito REAL, medido no log do dono.
# O bash lê o script SOB DEMANDA, por posição de BYTE. Quando o `git pull` reescreve o arquivo
# que está sendo executado, o bash continua lendo no MESMO offset do arquivo NOVO — e o commit
# que insere linhas no topo desloca tudo. Na 1ª rodada diária (8be909fa) isso **pulou o passo do
# radar inteiro em silêncio**: o log foi de VLANCE direto para a triagem, sem uma linha do radar,
# e ainda assim terminou com "fim." e exit 0.
# Reproduzido em seco: script que se sobrescreve no meio ou salta bloco ou quebra em linha
# partida. Ou seja: **quanto maior a correção que eu mandar, maior a chance de ela não rodar** —
# o pior tipo de bug, porque some justamente na rodada que traz o conserto.
# O `exec` resolve na raiz: relê o arquivo do zero. `RUNNER_REEXEC` impede laço infinito, e o
# `exec 9>` lá em cima reabre a trava (fecha a antiga, então não conflita consigo mesmo).
if [ "${RUNNER_SEM_AUTOUPDATE:-0}" != "1" ]; then
  _antes="$(git rev-parse HEAD 2>/dev/null || echo '?')"
  if git -C "$(pwd)" pull --ff-only --quiet 2>/dev/null; then
    _depois="$(git rev-parse HEAD 2>/dev/null || echo '?')"
    if [ "$_depois" != "$_antes" ]; then
      if [ "${RUNNER_REEXEC:-0}" = "1" ]; then
        echo "[$(date)] AVISO: código mudou DE NOVO no mesmo ciclo ($_antes → $_depois); seguindo sem reiniciar."
      else
        echo "[$(date)] código atualizado ($(git rev-parse --short "$_antes" 2>/dev/null || echo '?') → $(git rev-parse --short HEAD)) — reiniciando na versão nova"
        export RUNNER_REEXEC=1
        exec "$_SELF" "$@"
      fi
    else
      echo "[$(date)] código já atualizado ($(git rev-parse --short HEAD))"
    fi
  else
    echo "[$(date)] AVISO: git pull não avançou — rodando com $(git rev-parse --short HEAD 2>/dev/null || echo 'versão desconhecida'). Alteração local pendente?"
  fi
fi

echo "===== [$(date)] runner residencial ($(git rev-parse --short HEAD 2>/dev/null || echo '?')) ====="

# ORIGEM DA RODADA (20/10, #249): agenda (cron/Windows) ou recuperador (máquina voltou depois de >6 h fora). Junto,
# há quantas horas foi a última rodada COMPLETA — buraco de madrugada passa a ser dado no banco, não dedução.
_ult="$(cat "$HOME/.bidpro-runner.ultimo" 2>/dev/null || echo 0)"
_gap_h=$(( ( $(date +%s) - _ult ) / 3600 ))
[ "$_ult" = "0" ] && _gap_h="?"
node scripts/runner-carimbo.mjs runner_residencial_rodada \
  "inicio $(date -u +%FT%TZ) origem=${RUNNER_ORIGEM:-agenda} host=$(hostname 2>/dev/null || echo "${HOSTNAME:-sem-nome}") ultima_completa_ha_h=${_gap_h}${RUNNER_SO:+ parcial=$RUNNER_SO}" || true

# rodar <FONTE> <comando...> : só executa se o GATE liberar (2x/semana, sem overlap); conclui no sucesso.
#
# ATENÇÃO (lição de 11/08): `exit 0` do scraper NÃO é prova de coleta. O RJ rodava em
# dry-run por falta de uma variável, saía com 0, o gate carimbava "coletei" e o carimbo
# bloqueava o caminho pago — 12 dias de acervo congelado, tudo verde. O `concluir` agora
# consulta o acervo antes de carimbar (migração coleta_gate_concluir_exige_prova.sql) e
# sai 4 quando não houve gravação; a linha abaixo torna isso VISÍVEL no log do runner.
# RODADA PARCIAL (27/09): `RUNNER_SO=LEJE,FREITAS,HASTA,MILAN ./scripts/runner-residencial.sh` roda
# SÓ o que está na lista (fontes do gate e passos sem gate: RADAR, TRIAGEM, MILAN, APURACAO_SUPERBID,
# APURACAO_ZUK, RECON_SPA). Serve para pôr em dia o que ficou para trás sem esperar a rodada inteira (~2 h).
# O gate continua valendo: fonte dentro da janela de 72 h é pulada do mesmo jeito.
# ESPERA DA EDIÇÃO (26/12): com o OBS ou o CapCut aberto no Windows, cada passo aguarda fechar, até o prazo da rodada
# (RUNNER_ESPERA_EDICAO_MIN, padrão 180; 0 desliga). Rodada PARCIAL não espera: foi alguém que pediu agora.
[ -f scripts/lib/esperar-edicao.sh ] && . scripts/lib/esperar-edicao.sh || esperar_edicao() { :; }
quer() {
  if [ -n "${RUNNER_SO:-}" ]; then [[ ",${RUNNER_SO^^}," == *",$1,"* ]]; return; fi
  esperar_edicao; return 0
}
rodar() {
  local fonte="$1"; shift
  quer "$fonte" || return 0
  if node scripts/coleta-gate.mjs claim "$fonte"; then
    # MOTIVO DA FALHA NO BANCO (26/10): o log ficava só no PC — SOLEON e GESTAO falharam 4–5 dias seguidos
    # (tentativa_em renovado, ultima_em parado) sem nenhum rastro legível de fora. Agora a saída vai também para
    # um arquivo temporário e, na falha, as últimas linhas viram sistema_heartbeat `runner_falha_<FONTE>`.
    local _out; _out="$(mktemp 2>/dev/null || echo "/tmp/bidpro-$fonte.out")"
    # TETO POR FONTE (07/11): a rodada de 03/11 16h ficou 4 DIAS presa num Chromium que não respondia
    # (recon-triagem-jucemg) e a trava de instância única (flock) fez TODAS as rodadas seguintes saírem com
    # "já há um runner em execução". PW, FREITAS, PECINI, SUBLIME, VENDASGOV, RJ… ficaram sem leitura desde
    # 01–02/11 sem nenhum erro. `timeout` devolve 124: cai no ramo de falha abaixo e o gate retenta.
    timeout --kill-after=2m "${RUNNER_TETO_FONTE:-90m}" "$@" 2>&1 | tee "$_out"; local _rc=${PIPESTATUS[0]}
    if [ "$_rc" -eq 0 ]; then
      node scripts/coleta-gate.mjs concluir "$fonte" \
        || { echo "  ⚠️ ($fonte saiu com sucesso mas NÃO gravou no acervo — janela segue aberta; investigue o scraper)"
             node scripts/runner-carimbo.mjs "runner_falha_$fonte" "rc=0 sem gravar no acervo | $(tail -c 240 "$_out" | tr '\n' ' ')" || true; }
    else
      echo "  ($fonte falhou — NÃO concluído; o gate retenta em ~15 min / próxima janela)"
      node scripts/runner-carimbo.mjs "runner_falha_$fonte" "rc=$_rc | $(tail -c 260 "$_out" | tr '\n' ' ')" || true
    fi
    rm -f "$_out"
    sleep 5   # respiro entre fontes (uma de cada vez, IP tranquilo)
  fi
}

# ── FONTE ATRASADA VAI PARA A FRENTE (27/09) ────────────────────────────────────────────────
# HASTA é a ÚLTIMA da fila por ser longa (decisão do dono, 29/08). Mas o computador desligando
# no meio fazia a rodada nunca chegar nela: 28 dias sem coleta (30/08→27/09), e os 584 lotes
# venceram sem reposição. Se ela passou de 7 dias sem concluir, roda PRIMEIRO; nos dias normais
# a ordem continua a de sempre. O gate impede rodar duas vezes.
if quer HASTA && node scripts/coleta-gate.mjs atrasada HASTA 168; then
  echo "[$(date)] HASTA atrasada (7+ dias) — rodando primeiro"
  rodar HASTA env HASTA_DRYRUN=0 HASTA_MAX_LOTES=600 node scripts/scraper-hasta.mjs
fi

# SOLEON (calil/vegas/3torres) — sem Cloudflare: fetch direto do IP residencial = grátis (SOLEON_NO_BD).
# TETO 400/tenant (09/11: com 150 e gate de 72 h, LANCESE listava 499 e tinha 227; HAMMERLEIL 601/461). TETO 150 (06/11): a lista já é lida inteira de graça (SITELEILOES enumera 595, JOAOEMILIO 462), mas o acervo
# tinha 300 e 197 — o teto de 40–60 detalhes por rodada, 2x/semana, não alcançava. Daqui é grátis (SOLEON_NO_BD),
# sequencial e com pausa; o teto só existe para a rodada não monopolizar o runner.
rodar SOLEON env SOLEON_NO_BD=1 SOLEON_DRYRUN=0 SOLEON_MAX_LOTES=400 node scripts/scraper-soleon.mjs
# SOLEON VEÍCULOS (21/10): mesmo cluster, /lotes/veiculo (~300 no site, 0 no acervo). Só via grátis.
# 30/11 (#410): teto 60 -> 250 por tenant. O LANCEJA saltou de 55 para 749 veiculos em 29/11 (leilao novo) e, a 60
# por rodada, o acervo levaria ~12 rodadas para alcancar o site — o leilao fecha antes. Via gratis: custo e so tempo
# (~1 s por detalhe, e so onde o catalogo e grande; os demais tenants tem menos de 60).
rodar SOLEON_VEICULOS env SOLEON_VEICULOS=1 SOLEON_NO_BD=1 SOLEON_DRYRUN=0 SOLEON_VEIC_MAX_LOTES=250 node scripts/scraper-soleon.mjs
# LEILÕES RN (30/11): saiu da Soleon em 28/10 e mandou feed próprio (JSON, grátis, sem navegador) — roda no PC e no celular.
rodar LEILOESRN env LEILOESRN_DRYRUN=0 node scripts/scraper-leiloesrn.mjs

# GESTAOLEILOES (granado/vinco/…) — Cloudflare: Chromium real (puppeteer) de IP residencial, sem BD.
rodar GESTAO env GESTAO_HEADLESS=1 GESTAO_DRYRUN=0 node scripts/scraper-gestao.mjs

# RJ Leilões — 100% Cloudflare: idem, Chromium real residencial.
# RJ_DRYRUN=0 é OBRIGATÓRIO: o default do scraper-rj.mjs é dry-run, e esta linha ficou sem
# ele desde sempre — o residencial parseava e descartava, sem nunca gravar uma linha (as
# outras fontes já traziam SOLEON_DRYRUN=0 / GESTAO_DRYRUN=0 / PECINI_DRYRUN=0).
rodar RJ env RJ_HEADLESS=1 RJ_DRYRUN=0 node scripts/scraper-rj.mjs

# PECINI — Cloudflare (só saía via Web Unlocker pago): Chromium real residencial, sem BD.
# 02/12 (#410): teto 40 -> 150 nas duas. O sitemap tem 96-140 lotes e o gate roda 2x/semana: a 40 por rodada a PECINI
# tinha 50 lotes do leilao de 15/12 fora do acervo e a SUBLIME, ~40 vendas diretas a religar. Caminho gratis (Chromium
# de casa); cada rodada passa a cobrir o sitemap inteiro, dentro do teto de 90 min por fonte.
rodar PECINI env PECINI_HEADLESS=1 PECINI_DRYRUN=0 PECINI_MAX_LOTES=150 node scripts/scraper-pecini.mjs
# SUBLIME (27/09) — mesma plataforma DefaultClean do Pecini, mas o lance só aparece depois do
# JS (template trimpath + POST com token). Só dá daqui: o Chromium local renderiza a página de
# lote quando o fetch puro traz o template vazio. Grátis, sem Bright Data.
# 27/09 (noite): a 1ª gravação saiu com lance = 10% da avaliação (campo da 3ª praça preenchido
# sem 3ª praça) e apartamentos barrados como "fração ideal" (cláusula de condomínio em outra
# ordem). Os dois corrigidos e conferidos em dry-run no PC (lote 3427: 40%, praças 19/10 e 22/10).
rodar SUBLIME env PECINI_TENANT=SUBLIME PECINI_HEADLESS=1 PECINI_DRYRUN=0 PECINI_MAX_LOTES=150 node scripts/scraper-pecini.mjs
# PW (22/10, triagem #292) — PW Leilões, mesma plataforma DefaultClean (lance renderizado por JS, como o Sublime).
# Gate próprio em coleta_cliente (PW, 24 h desde 09/11). Teto 200 novos (09/11: o padrão 40 deixava ~620 de 769 listados sem ler). Responde 400 a alguns clientes HTTP fora do navegador — aqui é Chromium.
rodar PW env PECINI_TENANT=PW PECINI_HEADLESS=1 PECINI_DRYRUN=0 PECINI_MAX_LOTES=200 node scripts/scraper-pecini.mjs
# ARNALDO (22/10, #292) — arnaldoleiloes.com.br (BH) dá 403 ao GitHub na página E no AJAX que traz lance e datas;
# daqui o fetch direto é grátis. Gate próprio em coleta_cliente (ARNALDO, 72 h).
rodar ARNALDO env ARNALDO_DRYRUN=0 node scripts/scraper-arnaldo.mjs

# Vlance (verdeamarelo/sudeste/capitalvalor) — API JSON que dá 403 em datacenter, mas do IP
# RESIDENCIAL o fetch DIRETO funciona e é GRÁTIS. VLANCE_NO_BD=1 = 100% residencial (sem Bright
# Data); se preferir BD como rede de segurança quando a casa também falhar, tire o VLANCE_NO_BD
# e exporte BRIGHTDATA_API_TOKEN/ZONE no ~/.bidpro-runner.env.
VLANCE_VEIC_JSON="${TMPDIR:-/tmp}/bidpro-vlance-veiculos.json"; rm -f "$VLANCE_VEIC_JSON"
rodar VLANCE env VLANCE_NO_BD=1 VLANCE_VEIC_JSON="$VLANCE_VEIC_JSON" python3 scripts/scraper_vlance.py --supabase --ignorar-robots
# VEÍCULOS VLANCE (21/10): a mesma chamada acima já trouxe os veículos (antes jogados fora). Só
# converte o arquivo que ELA escreveu agora (apagado antes) — gêmeo da LJUD não entra de novo.
if quer VLANCE && [ -s "$VLANCE_VEIC_JSON" ]; then node scripts/vlance-veiculos.mjs "$VLANCE_VEIC_JSON" || echo "  (VLANCE veículos falhou — imóveis já gravados)"; fi

# ── DOCUMENTOS BLOQUEADOS PELO ANTI-BOT (02/12) ─────────────────────────────────────────────
# Pedido do dono: reduzir o Bright Data. A cota `docs` era 46% das chamadas pagas (1.203 em 4 semanas), quase toda
# PDF de leiloeiro que barra IP de DATACENTER — e 311 lotes ativos parados em `bloqueado`. Daqui o IP é residencial:
# pega SÓ os bloqueados (documentos_fila_bloqueados) e NUNCA chama o pago. Enquanto esta máquina dá sinal
# (residencial_ativo), o GitHub adia o pago e deixa o bloqueado para cá. Sem gate: grava em imovel_anexos/Storage,
# não no acervo. Rodando todo dia, 60 lotes por rodada esvaziam a fila em ~5 dias e depois só acompanham o que entra.
quer DOCS && { timeout --kill-after=2m 40m env DOCS_RESIDENCIAL=1 DOCS_LOTE="${DOCS_LOTE_RESIDENCIAL:-60}" DOCS_MAX_MIN=30 \
  node scripts/captura-documentos.mjs \
  || echo "  (documentos: rodada parcial ou falha — o que entrou está no 'Concluído:' acima; o resto segue bloqueado para a próxima)"; }

# ── RADAR DE EDITAIS DO DJEN/CNJ (29/08) ────────────────────────────────────────────────────
# Migrado do Bright Data para cá por decisão do dono: "vou rodar diariamente, migra o radar;
# caso fique 7 dias sem rodar no residencial, pode rodar pelo Bright Data".
#
# O DJEN bloqueia IP de DATACENTER — o Web Unlocker passava só porque sai por IP residencial.
# Daqui o IP já é residencial e o intermediário PAGO fica dispensável. Era o 2º maior consumidor
# da cota (106 requests na semana de 24/08; 88 num único dia).
#
# NÃO passa pelo `rodar`, e a razão é a mesma da triagem: aquele helper conclui com PROVA DE
# GRAVAÇÃO NO ACERVO, e o radar grava em `editais_leilao`, não em `imoveis_leilao` — pelo gate
# ele imprimiria "saiu com sucesso mas NÃO gravou no acervo" em TODA rodada, e alarme falso
# recorrente é o que treina o dono a ignorar o log.
#
# A convivência com o cron da Vercel é automática: este script grava `monitor_runs` com
# `erro: null` quando o pull passa, e o freio do cron pago só libera o Bright Data depois de 7
# dias sem NENHUM sucesso. Rodando aqui todo dia, o caminho pago simplesmente nunca acorda.
# Falha aqui não derruba a rodada: o acervo do dia já entrou nos passos acima.
# A mensagem de falha NÃO diz "nada foi gravado": um run pode gravar dezenas de editais e ainda
# assim sair 1 porque UM combo tribunal×termo caiu (foi o caso da 1ª rodada real: 98 editais
# gravados, `exit 1` por `TRT15: fetch failed`). Dizer "sem efeito" ali seria o instrumento
# reportando outra coisa — leia os `vistos=/novos=` da linha acima, que são o que de fato entrou.
quer RADAR && { node scripts/radar-editais-residencial.mjs \
  || echo "  (radar: run PARCIAL ou falho — o que entrou está no 'novos=' acima; não conta como sucesso, e a rede de segurança paga entra após 7 dias sem NENHUM sucesso)"; }

# ── LEILOEIROS CREDENCIADOS NOS TRIBUNAIS (29/10) ───────────────────────────────────────────
# Uma vez por semana (o próprio script pula se importou há menos de 6 dias): TJSP, EXE-PJe dos TRTs e planilhas do
# TRT4/TRT18 → `leiloeiro_tribunal`, cruzado com junta/triagem/acervo. Quem sai 'fora' (credenciado e sem nada nosso)
# entra no radar por nome logo abaixo. Grava em `leiloeiro_tribunal`, não no acervo — por isso não passa pelo `rodar`.
# TRT7/12/13/15/22/23 recusam cliente que não é navegador (403): ficam no aviso, sem marcar ninguém como sumido.
quer TRIBUNAIS && { node scripts/importar-leiloeiros-tribunais.mjs \
  || echo "  (tribunais: nenhuma lista lida — a de semana passada continua valendo)"; }

# ── RADAR POR LEILOEIRO SEM SITE (28/10) ────────────────────────────────────────────────────
# O radar acima busca por TERMO em 5 tribunais; este busca, no Brasil todo, pelo NOME de 1/7 dos leiloeiros ATIVOS da
# junta sem site (em 7 dias passa por todos; janela de 10 dias). Mesmo filtro, parser e dedup do radar por termo, e
# `monitor_runs` próprio ('radar-editais-djen-leiloeiros') — não mexe no freio do caminho pago. Só existe aqui: o DJEN
# recusa IP de datacenter e esta busca não tem rede de segurança paga.
quer RADAR && { node scripts/radar-leiloeiros-residencial.mjs \
  || echo "  (radar por leiloeiro: fatia parcial ou falha — o que entrou está no 'novos=' acima; a fatia de amanhã é outra, e esta volta em 6 dias)"; }

# ── TRIAGEM RESIDENCIAL DOS BLOQUEADOS (29/08) ──────────────────────────────────────────────
# NÃO coleta lote: descobre QUAL PLATAFORMA rodam os sites que recusaram o acesso grátis.
#
# A triagem da JUCEMG deixou 53 sites como `bloqueado`, e em 51 deles `plataforma` ficou NULA
# — o Cloudflare devolveu "Just a moment..." e o HTML nunca foi lido. Ou seja: 53 leiloeiros
# hoje contados como "custa Bright Data" sem que ninguém saiba se já teriam parser pronto.
# Dois já se sabe que sim (adrianoleiloeiro e angelabecharaleiloes, ambos Superbid).
#
# Daqui — Chromium real, IP de casa — o desafio do Cloudflare cai, e a descoberta continua
# custando R$ 0. Quem se revelar rodando plataforma que já parseamos entra por CONFIGURAÇÃO
# (um tenant), não por parser novo. A lista vem do BANCO (só os bloqueados), então a rodada
# custa ~53 páginas e não 141 — e serve JUCESP/JUCERJA/JUCEES do mesmo jeito, sem editar nada.
#
# Sai por último de propósito: é DESCOBERTA, não coleta. Se o Chromium engasgar aqui, o acervo
# do dia já entrou.
# NÃO passa pelo `rodar`, e a razão importa: aquele helper conclui com PROVA DE GRAVAÇÃO NO
# ACERVO (`coleta_gate_concluir_exige_prova.sql`). A triagem grava em `leiloeiro_triagem`, não
# em `imoveis_leilao` — pelo gate ela imprimiria "saiu com sucesso mas NÃO gravou no acervo"
# em TODA rodada. Alarme falso recorrente é o que treina o dono a ignorar o log (lição da
# CREPALDI). Descoberta tem contrato diferente de coleta, então roda direto.
# Falha aqui não derruba a rodada: o acervo do dia já entrou nos passos acima.
# 07/11: com teto. Foi ESTE passo que prendeu a máquina de 03 a 07/11 (ver `rodar`).
quer TRIAGEM && { timeout --kill-after=2m 40m env TRIAGEM_HEADLESS=1 TRIAGEM_BLOQUEADOS=1 node scripts/recon-triagem-jucemg.mjs \
  || echo "  (triagem residencial falhou — sem efeito no acervo; roda de novo na próxima janela)"; }

# VENDASGOV — Imóveis da União (SPU/SERPRO). Veio do GitHub Actions em 29/08 sob a hipótese de
# que o WAF do SERPRO bloqueava IP de DATACENTER. Daqui o IP já é residencial, mesmo remédio de
# HASTA, RJ e PECINI. Custo: zero (fetch direto, sem Bright Data — o Puppeteer saiu da função
# em 30/08, ver o cabeçalho de `scraperVendasGov` em scraper-puppeteer.mjs).
# ✅ A HIPÓTESE DO WAF CAIU (10/09) — e ficou provada errada por 11 dias de dado, não por
# suposição nova: `fonte_saude.enumerados` (o que a API DECLARA ter) veio "2" em TODA execução
# de 30/08 a 10/09, o que só é possível se o fetch daqui está funcionando (sem IP a resposta
# nem teria total para declarar). O bloqueio nunca foi o problema depois do dia 30; o motivo
# `total 0<3` no monitor é boilerplate do limiar de qualidade (sempre igual, zero informa) e
# escondia isso. O que falta saber é POR DENTRO da resposta: se as 5 salas declaram tudo na
# mesma ou 4 delas mudaram de nome/sumiram, e se os poucos itens reais caem no filtro de
# valor/UF obrigatório do `mapImovelVG`. Diagnóstico por sala foi adicionado ao `motivo` de
# `fonte_saude` (10/09) para a PRÓXIMA execução já trazer a resposta — leia
# `fonte_saude` (fonte=VENDASGOV, mais recente) antes de suspeitar do IP de novo.
rodar VENDASGOV env SCRAPER_FONTES=VENDASGOV node scripts/scraper-puppeteer.mjs

# FRAZAO (19/12, #534): o site limita por IP (HTTP 429) e o runner do GitHub sai com 16–21 de 22 leilões vazios em
# toda rodada (incompleta não desativa, mas o acervo envelhece). Aqui, de IP residencial. O GitHub segue de reserva.
rodar FRAZAO env SCRAPER_FONTES=FRAZAO node scripts/scraper-puppeteer.mjs

# EMILIOMATOS (19/12, #587): eventos e lotes já vêm de graça (direto → banco); a única parte paga era a home montada
# pelo Firecrawl, que dá 403 em TODA rodada desde 23/11. Lido só 1x/semana, o acervo oscilava com o giro de eventos
# (302 → 99 → 105 → 36): evento novo esperava até 7 dias e o que acabava no meio da semana seguia ativo. Aqui, a cada
# 24 h e sem crédito (EMILIOMATOS_SEM_FIRECRAWL=1: fica só a home estática, que é a que funciona).
rodar EMILIOMATOS env EMILIOMATOS_SEM_FIRECRAWL=1 EMILIOMATOS_DRYRUN=0 EMILIOMATOS_MAX_LOTES=300 node scripts/scraper-emiliomatos.mjs

# GLOBOLEILOES (17/09) — site ganhou Cloudflare (não tinha em 07/09), em cima da migração
# pra SPA Inertia.js: nem CI/datacenter nem Bright Data Web Unlocker passam (confirmado, ver
# leiloeiro_conhecimento). De IP residencial passa direto, mesmo remédio de RJ/GESTAO/PECINI —
# fetch `dom` (Puppeteer puro), sem Bright Data. Parser reescrito e já confirmado gravando
# dado real em produção nesta sessão (1 imóvel real, Votorantim/SP). Excluído do `schedule`
# de scraper-dom.yml de propósito (roda só no push, como sinalizador) — este runner é o
# caminho de produção enquanto o site continuar atrás do Cloudflare.
# 29/09: REESCRITO para ler o JSON `data-page` (lib/globo-json.mjs) — o `dom` achava 0 lote. O
# banco (pg_net) e a CI recebem 200 hoje; se a CI levar 403, o coletor cai sozinho na via banco.
rodar GLOBOLEILOES env GLOBO_DRYRUN=0 node scripts/scraper-globo.mjs

# LEJE (27/09) — 403 ao IP de datacenter desde 24/09; proxy ISP não resolve (home passa, detalhe
# não — ver lib/motor/fontes/leje.mjs). Não estava aqui: ficou zerado sem nenhum caminho vivo.
rodar LEJE env LEJE_DRYRUN=0 node scripts/scraper-leje.mjs

# SEU IMÓVEL BB (24/12, #812) — portal de imóveis do Banco do Brasil. 403 ao servidor do GitHub já no catálogo; do PC abre
# direto, grátis. Roda aqui por decisão do dono (24/12), 1x/dia. Os lotes que a GESTAOLEILOES já traz saem como repetidos.
rodar SEUIMOVELBB env SEUIMOVELBB_DRYRUN=0 node scripts/scraper-seuimovelbb.mjs

# BAYIT (16/11) — era a única fonte no caminho PAGO: o site recusa IP de datacenter (400 pelo pg_net), mas de IP
# residencial o /sitemap.xml (feed XML completo) abre direto. Aqui sai de graça; o scraper-bayit.yml da CI continua
# pelo Bright Data como rede de segurança.
rodar BAYIT env BAYIT_NO_BD=1 BAYIT_DRYRUN=0 node scripts/scraper-bayit.mjs

# DEGRAU_RESIDENCIAL (04/11) — LeilãoNet e Positivo Leilões, plataforma Degrau (mesmo coletor do LEILAOELETRONICO).
# O feed /sitemap.xml dá 400 ao servidor do banco e 200 daqui; ficam fora da rodada do GitHub (`soResidencial`).
# Fetch direto, grátis (semBD). Dry-run de 04/11: 22 + 13 imóveis prontos.
rodar DEGRAU_RESIDENCIAL env LEILAOELETRONICO_TENANTS=leilaonet,positivo LEILAOELETRONICO_DRYRUN=0 node scripts/scraper-leilaoeletronico.mjs

# FREITAS (27/09) — freitasleiloeiro.com.br, imóveis. Recusa o IP do GitHub; de casa é fetch
# direto, grátis (FREITAS_BD desligado por padrão).
# 27/09: FREITAS_BD=1 — a via direta falhou também do PC (motivo agora vai para fonte_saude);
# o Bright Data já coletou este site (recon 26-27/09). Custo limitado pelo teto `freitas` 25/sem.
# 21/10: catálogo via ajax traz ~135 lotes (eram 12); teto 150 p/ caber tudo — detalhe é grátis (DOM), e o
# pago segue preso ao teto `freitas` (25/sem) do Bright Data.
rodar FREITAS env FREITAS_DRYRUN=0 FREITAS_BD=1 FREITAS_MAX_LOTES=150 node scripts/scraper-freitas.mjs
# VEÍCULOS DAS FONTES DO MOTOR (21/10, pedido do dono): ~3.000 veículos à venda que o motor de imóveis
# descartava. Mesmo parser de cada fonte, conversão em lib/veiculo-do-lote.mjs. Só via grátis (VEIC_BD
# desligado); 150 detalhes por fonte por rodada, os novos primeiro — o acervo grande entra em poucos dias.
rodar VEICULOS_MOTOR env VEIC_FONTES=freitas VEIC_DRYRUN=0 VEIC_MAX_LOTES=150 node scripts/scraper-veiculos-motor.mjs

# UBERLANDIALEILOES (28/09) — Plataforma Leiloar (leiloesuberlandia.com.br). HTTP 403 ao IP do
# GitHub (Azure); o servidor do banco (AWS) recebeu 200 no recon. Fetch direto, grátis (semBD —
# nunca cai no pago). Parser validado em fixtures reais (npm run testar:leiloar). Se o motivo em
# fonte_saude vier "HTTP 403" também daqui, o bloqueio não é só de datacenter: reavaliar.
rodar UBERLANDIALEILOES env LEILOAR_DRYRUN=0 node scripts/scraper-leiloar.mjs

# CRLEILOES (27/09) — crleiloes.com.br: Cloudflare por reputação de IP de datacenter; daqui é
# fetch direto, grátis. O workflow do GitHub (Bright Data) vira reserva semanal com freio.
# 27/09 (2ª rodada): do PC também dá `challenge` do Cloudflare — o bloqueio não é só de
# datacenter. Sai do runner; a coleta segue pelo GitHub (scraper-crleiloes.yml, semanal, Bright
# Data com teto `crleiloes` 40/sem). Deixar aqui só gastaria tempo da rodada.
# rodar CRLEILOES env CRLEILOES_NO_BD=1 CRLEILOES_DRYRUN=0 node scripts/scraper-crleiloes.mjs

# RECON MILAN (27/09, UMA VEZ) — milanleiloes.com.br é Next.js (backend da plataforma Gestão, CDN
# d335luupugsy2) e monta tudo no navegador; do GitHub vem vazio e o Bright Data dá timeout nas
# páginas internas. Daqui o navegador grava as chamadas de API em recon_dump para o coletor ser
# escrito. RECON_UMA_VEZ: não repete se já gravou nos últimos 30 dias. Falha não derruba a rodada.
# 27/09 (2ª rodada): do PC o Milan também dá challenge do Cloudflare (recon_dump 62). O coletor
# roda pelo GitHub com Bright Data (scraper-milan.yml) — recon daqui não tem mais o que ver.

# RECON LEILOEIRO EDUARDO (22/10, #292, UMA VEZ) — leiloeiroeduardo.com.br (plataforma Roisoft) dá 403
# ao IP do banco (AWS) e do GitHub. Daqui o navegador grava a home e as chamadas de API em recon_dump
# para o coletor ser escrito. RECON_UMA_VEZ: não repete com dump útil < 30 dias. Falha não derruba nada.
quer RECON_EDUARDO && { env RECON_BASE=https://www.leiloeiroeduardo.com.br RECON_ROTAS=/ RECON_DUMP=1 RECON_UMA_VEZ=1 \
  node scripts/recon-dom-browser.mjs || echo "  (recon Leiloeiro Eduardo falhou — sem efeito no acervo)"; }

# (27/09) O recon único de dilsonmoreira/jmfleiloes cumpriu o papel: eram lojas da rede Superbid
# (recon_dump 75/76) e entraram no passo SUPERBID abaixo.

# ── REDE SUPERBID: SUPERBID + SOLD + VEÍCULOS SUPERBID (23/09, decisão do dono) ─────────────
# O Cloudflare corta o GitHub depois da 1ª página da offer-query (100 de ~1.300 lotes em 23/09).
# Daqui o IP é residencial e a API responde inteira. Gate `SUPERBID` com intervalo de 20 h
# (DIÁRIO, não 2x/semana: acervo grande e com praça todo dia) e acervo SUPERBID+SOLD.
# RESERVA: o GitHub (leiloeiros/veiculos-puppeteer) só coleta a rede Superbid se este gate
# ficar 7+ dias sem concluir — e aí sai pelo proxy ISP. Ver navegadorRedeSuperbid().
# 25/09: + SBID9/SBID21/TOTALLEILOES/CREPALDI/KRONLEILOES — mesma offer-query, bloqueada no GitHub desde 24/09.
# 27/09: + DILSONMOREIRA/JMFLEILOES — lojas white-label da rede (stores 16253/16060).
# 08/10: + SUPERBID_GALERIA=1 — galeria completa de fotos (product.galleryJson, 2ª passada sem
# fieldList). Era opt-in desde 17/09 e NUNCA foi ligada: só 263 de 1.210 SUPERBID ativos tinham mais
# de 1 foto (as do teste manual de 17/09), o resto só a capa — caso do dono, sbid_5027338. Custo zero
# de Bright Data (fetch dentro do Chromium, IP residencial); medido em 17/09: ~7 min a mais.
rodar SUPERBID env SUPERBID_GALERIA=1 SCRAPER_FONTES=SUPERBID,SOLD,SUPERBID_VEICULOS,SBID9,SBID21,TOTALLEILOES,CREPALDI,KRONLEILOES,DILSONMOREIRA,JMFLEILOES node scripts/scraper-puppeteer.mjs

# ── APURAÇÃO SUPERBID/SOLD (23/09) ─────────────────────────────────────────────────────────
# Vendido/sem lance de ~7 mil lotes vencidos (imóveis SUPERBID+SOLD, veículos SUPERBID). A
# offer-query dá 403 do Cloudflare em datacenter (Vercel e GitHub, até dentro do Chromium);
# daqui responde. Regra (totalBids/winnerBid/reservedPrice) validada em 23/09 contra 5 ofertas
# reais — scripts/testes/superbid-resultado.mjs. 400 lotes/rodada ≈ 10 min, 1 consulta/s.
# Não passa pelo `rodar`: grava resultado, não acervo (mesma razão do radar e da triagem).
# 24/09: 400 → 1.200 lotes/rodada. O cron é 1×/dia (08h BRT) e a fila era 5.633 lotes vencidos
# (≈14 dias a 400/dia). 1 consulta/s → ~20 min. Fila justa: nunca-apurado primeiro, mais recente antes.
quer APURACAO_SUPERBID && { env SBID_APLICAR=1 SBID_LIMITE=1200 node scripts/apurar-superbid-residencial.mjs \
  || echo "  (apuração SUPERBID falhou — sem efeito no acervo; ver a linha de distribuição acima)"; }

# ── APURAÇÃO ZUK + DATAS BIASI/LJUD/GRUPOLANCE (24/09, pedido do dono) ─────────────────────
# Os crons da Vercel dependem da subcota diária `geral` do Bright Data (25/dia), que esgota:
# ZUK ficava "sem conteúdo" (barra o Vercel, até em gru1) e BIASI/LJUD ganhavam ~2 datas/dia.
# Daqui as páginas abrem direto e de graça. Mesmas regras dos crons (uma cópia só) — ver o
# cabeçalho de scripts/apurar-e-datar-residencial.mjs. Sequencial, 1,5 s entre páginas.
# Validado EM SECO no GitHub antes de ligar aqui (workflow residencial-seco.yml).
quer APURACAO_ZUK && { env RESID_APLICAR=1 node scripts/apurar-e-datar-residencial.mjs \
  || echo "  (apuração ZUK / datas falhou — sem efeito no acervo; ver as linhas [apuração]/[datas] acima)"; }

# ── CEF: CSV BAIXADO À MÃO (30/11, #541) ─────────────────────────────────────────────────────
# A Caixa pôs o download da lista atrás de um antirrobô (Radware) em 29/11 — o scraper do GitHub toma 403 e até
# daqui cai num desafio de navegador. Não contornamos o desafio: o dono baixa os arquivos no site da Caixa
# ("Download da lista de imóveis", um por estado) e eles caem em Downloads. Aqui, todo Lista_imoveis_<UF>.csv
# MAIS NOVO que a última importação é lido pelo scraper.js em modo pasta (CEF_CSV_DIR). Pasta: CEF_CSV_PASTA no
# ~/.bidpro-runner.env ou, sem ela, a primeira /mnt/c/Users/*/Downloads que tiver os arquivos.
# 17/12 (dono): também a pasta Download do CELULAR (~/storage/downloads no Termux, depois de `termux-setup-storage`):
# o dono baixa no Chrome do próprio aparelho e o runner do celular importa sozinho, sem o PC ligado.
# 17/12: do IP do CELULAR a Caixa entrega o arquivo nacional a uma requisição simples, sem desafio (medido pelo
# comando cef-sonda: HTTP 200, 7,8 MB). Com CEF_BAIXAR=1 (só no runner-celular.sh) o runner baixa sozinho, UMA vez
# por rodada, sem seguir redirecionamento. Se vier o desafio do antirrobô, não baixa nada — não resolvemos desafio.
if [ "${CEF_BAIXAR:-0}" = 1 ] && [ -d "$HOME/storage/downloads" ]; then
  _cef_baixa="$(mktemp)"
  _cef_r=$(curl -sS -o "$_cef_baixa" -w "%{http_code}" --max-time 120 -A "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" \
    https://venda-imoveis.caixa.gov.br/listaweb/Lista_imoveis_geral.csv || echo erro)
  if [ "$_cef_r" = 200 ] && [ "$(wc -c < "$_cef_baixa")" -gt 1000000 ] && head -c 4000 "$_cef_baixa" | grep -q ";"; then
    mv "$_cef_baixa" "$HOME/storage/downloads/Lista_imoveis_geral.csv"
    echo "[$(date)] CEF: lista nacional baixada pelo celular ($(wc -c < "$HOME/storage/downloads/Lista_imoveis_geral.csv") bytes)"
  else
    rm -f "$_cef_baixa"
    echo "[$(date)] CEF: a Caixa não entregou o CSV (resposta $_cef_r) — fica o arquivo baixado à mão, se houver"
    node scripts/runner-carimbo.mjs runner_falha_CEF "download do CSV pelo celular: resposta $_cef_r" || true
  fi
fi
_cef_dir="${CEF_CSV_PASTA:-}"
if [ -z "$_cef_dir" ]; then
  for _d in /mnt/c/Users/*/Downloads "$HOME/storage/downloads"; do
    ls "$_d"/[Ll]ista_imoveis_*.csv >/dev/null 2>&1 && { _cef_dir="$_d"; break; }
  done
fi
if [ -n "$_cef_dir" ]; then
  _cef_marca="$HOME/.bidpro-cef-csv.marca"
  _cef_tmp="$(mktemp -d)"
  # A BARRA no fim importa (23/12): no Termux a pasta Download é um ATALHO, e o find sem barra não entra em atalho. O
  # celular baixava a lista todo dia e nunca a importava; só entrava quando alguém rodava o comando cef-importar.
  if [ -f "$_cef_marca" ]; then
    find "$_cef_dir/" -maxdepth 1 -iname 'Lista_imoveis_*.csv' -newer "$_cef_marca" -exec cp {} "$_cef_tmp"/ \;
  else
    find "$_cef_dir/" -maxdepth 1 -iname 'Lista_imoveis_*.csv' -mtime -3 -exec cp {} "$_cef_tmp"/ \;
  fi
  if ls "$_cef_tmp"/*.csv >/dev/null 2>&1; then
    echo "[$(date)] CEF: importando $(ls "$_cef_tmp" | wc -l) CSV(s) baixados à mão de $_cef_dir"
    if CEF_CSV_DIR="$_cef_tmp" node scripts/scraper.js; then
      touch "$_cef_marca"
    else
      node scripts/runner-carimbo.mjs runner_falha_CEF "importação do CSV manual falhou" || true
    fi
  else
    # 21/12: o CSV baixado não entrou e a rodada terminou sem rastro nenhum. "Não achei arquivo novo" vira carimbo,
    # com o mais recente que existe na pasta — senão ninguém distingue "não baixou" de "baixou e o runner não viu".
    _cef_ult="$(ls -t "$_cef_dir"/[Ll]ista_imoveis_*.csv 2>/dev/null | head -1)"
    node scripts/runner-carimbo.mjs runner_falha_CEF "nenhum CSV mais novo que a marca em $_cef_dir; mais recente: $(basename "$_cef_ult" 2>/dev/null) $(date -r "$_cef_ult" '+%d/%m %H:%M' 2>/dev/null); marca: $(date -r "$_cef_marca" '+%d/%m %H:%M' 2>/dev/null)" || true
  fi
  rm -rf "$_cef_tmp"
else
  node scripts/runner-carimbo.mjs runner_falha_CEF "nenhum Lista_imoveis_*.csv em /mnt/c/Users/*/Downloads (nem CEF_CSV_PASTA)" || true
fi

# ── ÚLTIMA DA FILA: HASTA (é a rodada longa) ────────────────────────────────────────────────
# HASTA (hastaleiloes.com.br — comitente CAIXA) — SPA que só renderiza no navegador E bloqueia
# IP de datacenter; do IP residencial o motor `dom` (Puppeteer) resolve os dois de uma vez.
# Acervo real ≈ 579 lotes em ~20 páginas (CSV do dono, 21/08): MAX_LOTES=600 cobre o acervo
# inteiro — e agora esse teto é USADO. Até 29/08 o motor era tudo-ou-nada (`novos.length ? novos
# : urls`): como quase toda rodada traz ao menos um lote novo, o refresh completo que este
# comentário prometia **nunca acontecia** — medido, 5 lotes tocados em 36 h contra 584 ativos.
# Agora a rodada gasta a sobra do teto relendo o acervo (praça próxima primeiro), então ela
# passa a levar ~40-60 min de verdade. É tempo, não dinheiro: `dom` = Chromium residencial,
# zero Bright Data. Gate 2x/semana.
# ⚠️ POR ISSO ELA É A ÚLTIMA (29/08, decisão do dono). Rodando ~1 h, ela empurrava tudo o
# que vinha depois: Vlance, o radar do DJEN (que tem caminho PAGO se ficar 7 dias sem
# rodar aqui) e a triagem. No fim da fila, uma rodada longa não custa nada a ninguém —
# e se um dia precisar encurtá-la, o ajuste é baixar HASTA_MAX_LOTES aqui, não mexer no motor.
rodar HASTA env HASTA_DRYRUN=0 HASTA_MAX_LOTES=600 node scripts/scraper-hasta.mjs

# Carimbo de RODADA COMPLETA (25/09, pedido do dono): o computador desligado (ou o WSL fechado)
# matava a rodada no meio — em 24/09 o log parou no fim da apuração SUPERBID e os passos
# seguintes nunca rodaram. `runner-se-atrasado.sh` (cron a cada 30 min) lê este carimbo e roda
# de novo assim que a máquina volta, se a última rodada COMPLETA passou de 6 h. Só é escrito
# aqui, no fim: rodada interrompida não conta como feita.
# Rodada PARCIAL (RUNNER_SO) não é rodada completa: carimbar aqui faria o runner-se-atrasado.sh
# achar que tudo rodou e pular a rodada inteira que ficou devendo (27/09).
if [ -z "${RUNNER_SO:-}" ]; then
  date +%s > "$HOME/.bidpro-runner.ultimo"
  node scripts/runner-carimbo.mjs runner_residencial_completa \
    "fim $(date -u +%FT%TZ) origem=${RUNNER_ORIGEM:-agenda} host=$(hostname 2>/dev/null || echo "${HOSTNAME:-sem-nome}")" || true
else
  echo "[$(date)] rodada parcial (RUNNER_SO=$RUNNER_SO) — carimbo de rodada completa NÃO gravado"
fi
echo "[$(date)] fim."
