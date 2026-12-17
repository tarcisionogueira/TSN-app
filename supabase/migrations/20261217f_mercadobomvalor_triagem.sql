-- 17/12: leitor MERCADOBOMVALOR (scripts/scraper-mercadobomvalor.mjs) lê a vitrine da rede Bom Valor em
-- mercado.bomvalor.com.br/busca/segmento/imoveis (pg_net, sem Bright Data/Firecrawl). Os white-labels da rede
-- (America, Muniz e os demais) mostram os MESMOS eventos com o nome do leiloeiro carimbado; o acervo entra uma vez só,
-- pela vitrine, com o leiloeiro real de cada lote (nome_leiloeiro do JSON da página).
-- Seco 17/12: 447 cards; 212 espelhos do Comprei (PGFN) fora; 235 lidos; 232 prontos; 45 já vinham por
-- GLOBOLEILOES/EMILIOMATOS (mesmo id MBV) e ficam fora; 187 entram na próxima rodada agendada do scraper-dom.
-- Leiloeiros com lote próprio no seco: Fernando Gonçalves Costa (Mult, 35), Paulo Tolentino (5), Evandro Martins (2),
-- Sebastião Costa Neto (1). America e Muniz: 0 lote com o nome deles na vitrine em 17/12.
insert into public.leiloeiro_triagem (dominio, plataforma, status_http, parser_existente, catalogo_ok, erro, titulo, pistas, medido_em)
select d, 'BOMVALOR', 200, 'mercadobomvalor', 'sim', null, null, p, now()
from (values
  ('americaleiloes.com.br', 'white-label da rede Bom Valor; coletado pela fonte MERCADOBOMVALOR (mercado.bomvalor.com.br). 17/12: 0 lote com o nome do leiloeiro na vitrine'),
  ('munizleiloes.com.br',   'white-label da rede Bom Valor; coletado pela fonte MERCADOBOMVALOR (mercado.bomvalor.com.br). 17/12: 0 lote com o nome do leiloeiro na vitrine'),
  ('multleiloes.com',       'rede Bom Valor; coletado pela fonte MERCADOBOMVALOR. Seco 17/12: 35 imóveis do leiloeiro'),
  ('paulotolentino.com.br', 'rede Bom Valor; coletado pela fonte MERCADOBOMVALOR. Seco 17/12: 5 imóveis do leiloeiro'),
  ('martinsleiloes.com.br', 'rede Bom Valor; coletado pela fonte MERCADOBOMVALOR. Seco 17/12: 2 imóveis do leiloeiro'),
  ('costanetoleiloeiro.com.br', 'rede Bom Valor; coletado pela fonte MERCADOBOMVALOR. Seco 17/12: 1 imóvel do leiloeiro')
) v(d, p)
on conflict (dominio) do update set plataforma = excluded.plataforma, status_http = excluded.status_http,
  parser_existente = excluded.parser_existente, catalogo_ok = excluded.catalogo_ok, erro = excluded.erro,
  pistas = excluded.pistas, medido_em = excluded.medido_em;

select public.leiloeiro_junta_recruzar(true, array(
  select distinct dominio from public.leiloeiro_junta where coletado_via like '%codigo%' and dominio is not null
  union select unnest(array['americaleiloes.com.br','munizleiloes.com.br','multleiloes.com','paulotolentino.com.br',
                            'martinsleiloes.com.br','costanetoleiloeiro.com.br'])
));
