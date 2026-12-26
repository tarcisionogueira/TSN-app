# ESPERA A EDIÇÃO DE VÍDEO TERMINAR (26/12, pedido do dono): o PC tem 2 núcleos e a coleta ocupava ~3 dos 4
# processadores lógicos enquanto ele gravava. Com o OBS ou o CapCut aberto no Windows, a coleta para ANTES do próximo
# passo e retoma quando os dois fecharem. O passo que já está rodando termina (interromper perderia a leitura dele).
# Carregado (source) por runner-residencial.sh; `quer()` chama esperar_edicao antes de cada passo.
#
# PRAZO: RUNNER_ESPERA_EDICAO_MIN (padrão 180) é o total da RODADA, somando as pausas. Esgotou, a coleta segue mesmo com
# o programa aberto: PW, VENDASGOV e SUPERBID só saem deste PC e não podem depender de alguém lembrar de fechar o OBS.
# 0 desliga a espera. 180 min cabem nas 12 h de `residencial_ativo` (o GitHub não volta a pagar Bright Data à toa).
#
# Não consegui ler a lista de programas (celular, outro Linux, tasklist fora) = NÃO espera, e diz isso no log.
_EDICAO_TASKLIST="${RUNNER_TASKLIST:-/mnt/c/Windows/System32/tasklist.exe}"
_EDICAO_PASSO_S="${RUNNER_ESPERA_PASSO_S:-60}"
_edicao_gasto_s=0; _edicao_livre_em=-9999; _edicao_avisou=0

# 0 = editor aberto (nome em _edicao_prog) · 1 = nenhum · 2 = não deu para ler.
# Nome EXATO: CapCutService.exe fica de pé com o editor fechado. `</dev/null`: sem isso o tasklist come a entrada do script.
_edicao_aberta() {
  local lista; _edicao_prog=""
  lista="$(timeout 30 "$_EDICAO_TASKLIST" /FO CSV /NH </dev/null 2>/dev/null | tr -d '\0\r')"
  [[ "$lista" == *'"'* ]] || return 2
  _edicao_prog="$(grep -aioE '^"(obs64|obs32|capcut)\.exe"' <<<"$lista" | head -1 | tr -d '"')"
  [ -n "$_edicao_prog" ]
}

esperar_edicao() {
  local max_s=$(( ${RUNNER_ESPERA_EDICAO_MIN:-180} * 60 )) rc livres=0 ini=$SECONDS base=$_edicao_gasto_s
  [ "$max_s" -gt 0 ] && [ -e "$_EDICAO_TASKLIST" ] || return 0
  [ "$_edicao_gasto_s" -lt "$max_s" ] || return 0
  [ $(( SECONDS - _edicao_livre_em )) -ge "$_EDICAO_PASSO_S" ] || return 0   # conferido há pouco: não repete a cada passo pulado
  _edicao_aberta; rc=$?
  if [ "$rc" -ne 0 ]; then
    if [ "$rc" -eq 2 ] && [ "$_edicao_avisou" = 0 ]; then _edicao_avisou=1; echo "[$(date)] [edição] não consegui ler os programas do Windows — seguindo sem esperar"; fi
    _edicao_livre_em=$SECONDS; return 0
  fi
  echo "[$(date)] [edição] $_edicao_prog aberto — coleta em espera (restam $(( (max_s - base) / 60 )) min de prazo nesta rodada)"
  while :; do
    sleep "$_EDICAO_PASSO_S"
    _edicao_gasto_s=$(( base + SECONDS - ini ))
    if [ "$_edicao_gasto_s" -ge "$max_s" ]; then
      echo "[$(date)] [edição] prazo de $(( max_s / 60 )) min esgotado — a coleta segue mesmo com o editor aberto"; return 0
    fi
    _edicao_aberta; rc=$?
    [ "$rc" -eq 0 ] && { livres=0; continue; }
    # Duas leituras seguidas sem editor: fechar o OBS para abrir o CapCut não solta a coleta no meio.
    livres=$(( livres + 1 )); [ "$livres" -ge 2 ] && break
  done
  _edicao_livre_em=$SECONDS
  echo "[$(date)] [edição] editor fechado — coleta retomada após $(( (SECONDS - ini) / 60 )) min"
}
