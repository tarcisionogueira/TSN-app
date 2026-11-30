#!/usr/bin/env bash
# Runner residencial no CELULAR (Xiaomi/Termux, pendência #536 — 30/11).
#
# Por quê: em 25–28/11 o PC de casa ficou desligado e as fontes que só respondem a IP residencial
# pararam. O celular fica sempre ligado em casa, no mesmo IP. Não há Chromium no Termux, então o
# celular roda só as fontes que a medição de 30/11 (scripts/testes/precisa-navegador.mjs --so-fetch,
# rodada DO CELULAR) provou funcionar com busca simples: RJ 30 · PECINI 133 · GESTAO 120 marcadores.
# O fetchResidencial tenta a busca simples primeiro e só abre o navegador se ela falhar — aqui essa
# segunda via não existe, e a falha fica registrada na saúde da fonte como qualquer outra.
#
# Convive com o PC: o gate do banco (coleta_cliente_claim) impede as duas máquinas de raspar a
# mesma fonte ao mesmo tempo e segura cada fonte em 72 h. Rodada parcial (RUNNER_SO) não grava o
# carimbo de rodada completa — o recuperador do PC e a reserva do GitHub continuam valendo.
export RUNNER_ORIGEM=celular
# PW e VENDASGOV saíram na 1ª rodada (30/11): PW lista sem navegador mas os 200 detalhes não respondem
# (só 1 por fetch puro), e o coletor do VENDASGOV abre o Chromium logo no início. Ficam com o PC.
export RUNNER_SO="${RUNNER_SO:-GESTAO,RJ,PECINI,SUBLIME}"
exec bash "$(dirname "$0")/runner-residencial.sh"
