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
# 30/11 (noite): Chromium instalado no Termux (TUR) + ajustes do Android (lib/navegador-args.mjs). Simulação pela fila:
#   HASTA = 7 lotes listados, IGUAL ao PC em todas as rodadas → entra no celular.
#   PW    = 10 de 21 detalhes (PC: ~178 de 200) → fica no PC: o gate reserva a fonte por 72 h, e uma coleta pela
#           metade no celular tiraria a vez da coleta completa do PC.
#   VENDASGOV = falha também no PC desde 29/11 (0 lotes) — problema da fonte, não do aparelho.
# LEILOESRN (30/11): feed JSON próprio do leiloeiro, sem navegador.
# 30/11 (madrugada): simulação pela fila (coleta-seco) das fontes do runner do PC — todas IGUAIS ao PC, entram:
#   SOLEON (amostra CALIL/VEGAS/LANCESE) · SOLEON_VEICULOS (LANCEJA 749 listados) · ARNALDO 2/3 · GLOBOLEILOES 298/311 ·
#   LEJE 18/101 · BAYIT 71 no feed · DEGRAU_RESIDENCIAL (LEILAONET 20/22, POSITIVOLEIL 32/53) ·
#   UBERLANDIALEILOES (plataforma Leiloar inteira; 7 maiores tenants idênticos ao PC).
#   VLANCE: faltava `requests` no Termux (comando `deps-python` da fila); depois, 177 imóveis contra 153 do PC em 29/11 → entra.
# Convivência com o PC: o gate de 72 h faz quem chegar primeiro coletar; o outro pula. O celular vira o reserva sempre ligado.
export RUNNER_SO="${RUNNER_SO:-GESTAO,RJ,PECINI,SUBLIME,HASTA,LEILOESRN,SOLEON,SOLEON_VEICULOS,ARNALDO,GLOBOLEILOES,LEJE,BAYIT,DEGRAU_RESIDENCIAL,UBERLANDIALEILOES,VLANCE,FRAZAO,EMILIOMATOS,SEUIMOVELBB,DOCS}"
# SEUIMOVELBB (24/12, #812): portal do BB, só busca simples (sem navegador). O gate de 20 h faz o primeiro aparelho a chegar coletar
# e o outro pular: PC e celular se cobrem, sem coleta dobrada. Simulação pela fila: coleta-seco {fonte:SEUIMOVELBB}.
# DOCS (02/12): PDFs bloqueados pelo anti-bot, sem Bright Data — ver o bloco DOCUMENTOS em runner-residencial.sh.
# CEF (17/12): do IP do celular a Caixa entrega o CSV nacional sem desafio — o runner baixa e importa a cada rodada.
export CEF_BAIXAR=1
# FRAZAO (19/12, #534): 429 por IP no GitHub; do celular, IP residencial. 1ª rodada pela fila (runner {so:FRAZAO}).
exec bash "$(dirname "$0")/runner-residencial.sh"
