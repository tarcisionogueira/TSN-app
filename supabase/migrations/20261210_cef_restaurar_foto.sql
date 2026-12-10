-- 10/12: o backfill-fotos-caixa.yml (GitHub) rodou em 09/12 23:51, tomou recusa do antirrobô da Caixa em
-- TODAS as fotos (0 de 10.753) e tratou a recusa como "a Caixa não tem foto": zerou link_foto de 10.753 lotes
-- CEF (forma nº 5 — freio entregue como conteúdo; o run terminou verde). O script foi corrigido no mesmo commit.
--
-- A URL da foto da Caixa é DETERMINÍSTICA pelo número do imóvel (scripts/scraper.js: F<num>21.jpg) e abre
-- no navegador do cliente (conferido 09/12). Esta função devolve essa URL a lote CEF ativo sem foto, em lotes
-- pequenos (CLAUDE.md: backfill pesado compete com o app). Não toca lote com foto.
create or replace function public.cef_restaurar_foto(p_limite int default 2000)
returns int
language sql
security invoker
set search_path = public
as $$
  with alvo as (
    select id from imoveis_leilao
     where fonte in ('CEF','caixa') and ativo and coalesce(link_foto,'') = ''
       and substring(fonte_id from '^(?:cef_|caixa_)(\d+)$') is not null
     limit p_limite
  ), feito as (
    update imoveis_leilao i
       set link_foto = 'https://venda-imoveis.caixa.gov.br/fotos/F' || substring(i.fonte_id from '^(?:cef_|caixa_)(\d+)$') || '21.jpg'
      from alvo where i.id = alvo.id
    returning 1
  )
  select count(*)::int from feito;
$$;

comment on function public.cef_restaurar_foto(int) is
  '10/12: devolve a URL determinística da foto da Caixa a lote CEF ativo sem foto (reparo do backfill que zerou 10.753 em 09/12).';
