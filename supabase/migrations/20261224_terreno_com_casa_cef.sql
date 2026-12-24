-- "Terreno" da Caixa com casa em cima (24/12, Feira de Santana): mesma régua de api/_tipo-edificado.js, aplicada aos lotes
-- já gravados. Os novos saem certos do scripts/scraper.js.
with t as (
  select id,
    (regexp_match(descricao, '(\d+(?:\.\d+)?)\s*de [áa]rea total', 'i'))[1]::numeric as tot,
    coalesce((regexp_match(descricao, '(\d+(?:\.\d+)?)\s*de [áa]rea privativa', 'i'))[1]::numeric, 0) as priv,
    (regexp_match(descricao, '(\d+(?:\.\d+)?)\s*de [áa]rea do terreno', 'i'))[1]::numeric as ter,
    descricao ~* '[1-9]\d*\s*qto\(s\)' as comodos
  from public.imoveis_leilao
  where ativo and fonte = 'CEF' and tipo = 'terreno'
), v as (
  select id, ter, comodos,
    case when coalesce(nullif(priv, 0), tot) >= 15 and ter > 0
          and abs(coalesce(nullif(priv, 0), tot) - ter) / ter > 0.1
         then coalesce(nullif(priv, 0), tot) else 0 end as construida
  from t where tot is not null and ter is not null
)
update public.imoveis_leilao i
   set tipo = 'casa', area_m2 = nullif(v.construida, 0), titulo = regexp_replace(i.titulo, '^Terreno —', 'Casa —')
  from v
 where i.id = v.id and (v.comodos or (v.construida between 20 and 500 and v.ter <= 800));
