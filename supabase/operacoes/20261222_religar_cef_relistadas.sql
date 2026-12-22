-- 22/12 (#765) — RELIGAR os imóveis da Caixa desligados por data de leilão de edição anterior.
-- Rodar UMA vez, no SQL Editor do Supabase (é UPDATE em massa: fica com o dono, regra do CLAUDE.md).
-- Pré-requisito: migração 20261222g_cef_relistada_perde_data_vencida.sql aplicada (já está, 22/12).
--
-- Alvo: os 3.396 lotes CEF de leilão/licitação que a importação do CSV de 21/12 (23h UTC) gravou — ou seja, estavam
-- na lista da Caixa — e que o gatilho desligou como praca_vencida porque a data gravada era da edição anterior.
-- O gatilho novo, ao ver data_leilao = null com a data antiga já vencida, zera as datas e o resultado falso
-- ('vendido' de out/26). O lote volta ao ar como "data a confirmar".
-- enriquecido_em = null põe esses lotes na frente da fila do enriquecer-datas-cef, que lê a data nova no site da
-- Caixa e desliga (sumiu_da_fonte) os que a Caixa já tirou do site (~metade, pela amostra de 40).

update public.imoveis_leilao
   set data_leilao = null, ativo = true, suprimido_motivo = null, enriquecido_em = null
 where fonte = 'CEF' and not ativo and suprimido_motivo = 'praca_vencida' and status = 'disponivel'
   and atualizado_em >= '2026-12-21 22:30+00'
   and modalidade in ('extrajudicial', 'licitacao_aberta')
   and greatest(left(data_leilao, 10)::date, (data_leilao_2 at time zone 'America/Sao_Paulo')::date, data_fim) < current_date
returning fonte_id, ativo, data_leilao, data_fim, resultado_leilao;
-- Esperado: ~3.396 linhas, todas com ativo = true, data_leilao/data_fim/resultado_leilao vazios.
-- Se vierem com ativo = false, o gatilho novo não pegou: NÃO rode de novo, avise a sessão.

-- Depois: pedir ao celular a leitura das datas (600 por rodada; repetir até a fila zerar).
insert into public.celular_tarefas (comando, args) values ('cef-datas', '{"limite": 600}');
