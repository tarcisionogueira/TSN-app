-- PROXIMIDADES — o espelho suíço não serve de prova (05/12)
--
-- `overpass.osm.ch` é um extrato só da Suíça: para coordenada no Brasil responde 200, rápido e
-- com `elements: []`. Ele estava na lista de espelhos e contava como uma das DUAS fontes
-- distintas que o cron exige antes de gravar `pontos_proximos = '{}'` ("nenhum ponto de
-- interesse" na ficha). Medido hoje: está em `proximidades_espelhos` de 2.215 lotes ativos e
-- em TODOS os 110 gravados como vazio. A observação dele não é indício de nada.
--
-- Este reparo (o código parou de consultá-lo no mesmo commit):
--   1. lote gravado como vazio com o suíço entre as provas → volta à fila (`pontos_proximos` e
--      `proximidades_em` nulos, contador zerado). O job OSM diário e o cron recalculam.
--   2. lote ainda em observação → o suíço sai da lista; se não sobrar espelho, o contador zera.
update imoveis_leilao
   set pontos_proximos = null, proximidades_em = null, proximidades_vazios = 0,
       proximidades_vazio_em = null, proximidades_espelhos = null, proximidades_tentativas = 0
 where pontos_proximos = '{}'::jsonb
   and 'https://overpass.osm.ch/api/interpreter' = any(proximidades_espelhos);

update imoveis_leilao
   set proximidades_espelhos = nullif(array_remove(proximidades_espelhos, 'https://overpass.osm.ch/api/interpreter'), '{}'),
       proximidades_vazios = case
         when cardinality(array_remove(proximidades_espelhos, 'https://overpass.osm.ch/api/interpreter')) = 0 then 0
         else proximidades_vazios end
 where 'https://overpass.osm.ch/api/interpreter' = any(proximidades_espelhos);
