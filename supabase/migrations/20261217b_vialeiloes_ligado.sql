-- 17/12: Via Leilões (vialeiloes.com.br) ligada como tenant do leitor `leilovia`, depois do conserto do parser.
-- Causa: o parser ignorava a CATEGORIA do lote; a descrição da F-350 (lote 1129) trazia colada a ficha de um terreno
-- e o tipo pelo texto saía "Terreno". Agora a categoria fora de imóvel = não-imóvel, e a subcategoria dá o tipo.
-- Seco 17/12 (67 lotes): 1 imóvel pronto (apartamento, lote 2671, MS, R$ 20.000 — o site não informa a cidade),
-- 4 encerrados, 62 veículos (fora do acervo; o leilovia não tem caminho de veículos).
-- HC Leilões (mesma plataforma): nenhum lote gravado no acervo, nada a limpar.
insert into public.leiloeiro_triagem (dominio, plataforma, status_http, parser_existente, catalogo_ok, erro, titulo, pistas, medido_em)
values ('vialeiloes.com.br', 'LEILOVIA', 200, 'leilovia', 'sim', null, 'Via Leilões Judiciais e Extrajudiciais',
        'tenant vialeiloes do leilovia (17/12, após corrigir categoria do lote); seco: 1 imóvel ativo, 62 veículos fora', now())
on conflict (dominio) do update set plataforma = excluded.plataforma, status_http = excluded.status_http,
  parser_existente = excluded.parser_existente, catalogo_ok = excluded.catalogo_ok, erro = excluded.erro,
  titulo = excluded.titulo, pistas = excluded.pistas, medido_em = excluded.medido_em;

select public.leiloeiro_junta_recruzar(true, array(
  select distinct dominio from public.leiloeiro_junta where coletado_via like '%codigo%' and dominio is not null
  union select 'vialeiloes.com.br'
));
