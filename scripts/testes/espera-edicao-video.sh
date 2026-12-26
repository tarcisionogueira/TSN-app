#!/usr/bin/env bash
# A coleta espera o OBS/CapCut fechar, mas roda ao fim do prazo. Uso: bash scripts/testes/espera-edicao-video.sh (~20 s)
cd "$(dirname "$0")/../.." || exit 1
D="$(mktemp -d)"; trap 'rm -rf "$D"' EXIT
printf '#!/usr/bin/env bash\ncat "%s/lista"\n' "$D" > "$D/tasklist"; chmod +x "$D/tasklist"
export RUNNER_TASKLIST="$D/tasklist" RUNNER_ESPERA_PASSO_S=1
falhas=0; ok() { if [ "$2" = "$3" ]; then echo "ok  $1"; else echo "FALHOU $1: esperado [$3], veio [$2]"; falhas=1; fi; }
lista() { printf '"%s","1","Console","1","10 K"\r\n' "$@" > "$D/lista"; }
caso() { bash -c '. scripts/lib/esperar-edicao.sh; '"$1"; }
T='s=$SECONDS; esperar_edicao >/dev/null; d=$((SECONDS-s));'

lista explorer.exe CapCutService.exe
ok "sem editor (só o serviço do CapCut) não espera" "$(caso "$T"' [ $d -le 1 ] && echo sim')" sim
lista explorer.exe obs64.exe
( sleep 4; lista explorer.exe ) & 
ok "OBS aberto espera fechar" "$(caso "$T"' [ $d -ge 4 ] && [ $d -le 12 ] && echo sim')" sim; wait
lista CapCut.exe
ok "prazo esgotado: segue, e não espera de novo na rodada" \
  "$(caso 'export RUNNER_ESPERA_EDICAO_MIN=1; _edicao_gasto_s=56; '"$T"' a=$d; '"$T"' [ $a -ge 3 ] && [ $a -le 9 ] && [ $d -le 1 ] && echo sim')" sim
ok "RUNNER_ESPERA_EDICAO_MIN=0 desliga" "$(RUNNER_ESPERA_EDICAO_MIN=0 caso "$T"' [ $d -le 1 ] && echo sim')" sim
: > "$D/lista"
ok "lista ilegível não trava e avisa" "$(caso 'esperar_edicao' | grep -c 'não consegui ler')" 1
ok "sem tasklist (celular) não espera" "$(RUNNER_TASKLIST=/nao/existe caso "$T"' [ $d -le 1 ] && echo sim')" sim
# quer() de verdade, extraído do runner: rodada parcial não espera e continua filtrando.
lista obs64.exe
Q="$(sed -n '/^quer() {/,/^}/p' scripts/runner-residencial.sh)"
ok "rodada parcial filtra sem esperar" "$(RUNNER_SO=PW,rj caso "$Q"'; s=$SECONDS; quer PW && quer RJ && ! quer HASTA && [ $((SECONDS-s)) -le 1 ] && echo sim')" sim
ok "rodada completa passa por todo passo" "$(RUNNER_ESPERA_EDICAO_MIN=0 caso "$Q"'; quer PW && quer DOCS && echo sim')" sim
exit $falhas
