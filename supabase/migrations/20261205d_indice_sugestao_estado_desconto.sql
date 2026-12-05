-- Timeouts (05/12) · duas leituras de imoveis_leilao_mascarado por ESTADO ordenadas pelo desconto:
--  (a) /buscar (Busca.jsx, listagem): order by desconto desc NULLS LAST, id · limit 24. Sem índice na ordem, o planner
--      juntava bitmaps (estado × data_fim × modalidade), lia o heap inteiro do estado e ordenava: em SP 7.679 linhas,
--      9.300 blocos (~73 MB) para devolver 24 — 46 chamadas, média 1,2 s, máx. 5,4 s.
--  (b) SugestaoImovel (cartão de sugestão): estado + desconto mínimo, limit 60. Andava o índice GLOBAL de desconto
--      (inclui inativos) e descartava 7.321 linhas para achar 60 de SP: 4,7 s frio, máx. 7,7 s (77 chamadas).
--      O componente passou a pedir a MESMA ordem (nullsFirst:false; o desconto mínimo já exclui nulos, resultado igual)
--      para um índice só servir as duas.
-- O índice (estado, cidade_norm, desconto) existente só serve quando a cidade vem no filtro. Parcial em `ativo`
-- apenas: os demais filtros chegam como parâmetro (plano genérico do PostgREST) ou passam pelo CASE da view.
create index if not exists idx_imoveis_ativo_estado_desc_id
  on public.imoveis_leilao (estado, desconto_percentual desc nulls last, id)
  where ativo;
-- Primeira versão desta migração criou idx_imoveis_ativo_estado_desc (desc NULLS FIRST, sem id) — redundante agora.
-- DROP fica com o dono (CLAUDE.md): drop index concurrently if exists public.idx_imoveis_ativo_estado_desc;
