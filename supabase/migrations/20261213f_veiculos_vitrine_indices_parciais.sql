-- /veiculos estourando o statement_timeout do `anon` (3 s) — 13/12.
--
-- Medido em 13/12: a listagem padrão e a lista de cidades levam 24–70 ms com o cache QUENTE, mas cada uma
-- visita ~3.700 blocos do heap de veiculos_leilao (linhas largas: 115 MB de heap + 291 MB de TOAST para 70 mil
-- linhas, ~1,7 linha por bloco). O banco tem shared_buffers de 256 MB para 2,2 GB; quando os crons de coleta
-- e reconciliação (madrugada) varrem imoveis_leilao/veiculos_leilao, esses blocos saem do cache e a mesma
-- consulta, a frio, passa dos 3 s do visitante (erros_cliente: veiculos_vitrine ×5 e veiculos_cidades ×7,
-- o último às 02:55 de 13/12).
--
-- Dois índices PARCIAIS pequenos, com o mesmo predicado da view veiculos_vitrine (status_patio='confirmado'),
-- deixam as duas leituras em index-only scan: o índice inteiro cabe e fica no cache, e o heap só é tocado
-- para as 20 linhas da página.

create index if not exists veiculos_vitrine_cidades_idx
  on public.veiculos_leilao (estado, cidade)
  where ativo and status_patio = 'confirmado' and cidade is not null and estado is not null;

create index if not exists veiculos_vitrine_lista_idx
  on public.veiculos_leilao (atualizado_em desc nulls last)
  include (data_leilao)
  where ativo and status_patio = 'confirmado' and (is_sucata is null or not is_sucata);
