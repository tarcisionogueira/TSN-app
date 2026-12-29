-- REVISTA: gravação compacta das páginas (29/12). O texto entra só no banco; o repositório é público.
-- Formatos: {"m":[chapeu,titulo,linha,[paragrafos],destaque]} · {"c":[chapeu,titulo,intro,[[t,v,forte]],leitura,nota]}
--           {"p":[titulo,intro,[[t,x]]]} · {"t":[chapeu,titulo,intro,[colunas],[[linhas]],leitura,fonte]} · {"k":[titulo,[itens]]}
-- Qualquer um aceita "s" (nome da seção no índice). Entra depois da página de título `p_depois_de`.
create or replace function public.revista_inserir_compacto(p_edicao integer, p_depois_de text, p_paginas jsonb)
 returns integer
 language plpgsql
 set search_path to 'public'
as $function$
declare pos integer; prontas jsonb;
begin
  if current_user not in ('postgres', 'service_role') then raise exception 'somente servidor'; end if;
  select c.ordem into pos from ebook_capitulos c join ebooks_admin e on e.id = c.ebook_id
   where e.colecao = 'revista' and e.edicao = p_edicao and c.titulo = p_depois_de;
  if pos is null then raise exception 'edição % não tem a página "%"', p_edicao, p_depois_de; end if;
  select jsonb_agg(jsonb_strip_nulls(case
      when x ? 'm' then jsonb_build_object('tipo', 'materia', 'chapeu', x #> '{m,0}', 'titulo', x #> '{m,1}', 'linha', x #> '{m,2}', 'paragrafos', x #> '{m,3}', 'destaque', x #> '{m,4}')
      when x ? 'c' then jsonb_build_object('tipo', 'conta', 'chapeu', x #> '{c,0}', 'titulo', x #> '{c,1}', 'intro', x #> '{c,2}', 'linhas', x #> '{c,3}', 'leitura', x #> '{c,4}', 'nota', x #> '{c,5}')
      when x ? 'p' then jsonb_build_object('tipo', 'passos', 'titulo', x #> '{p,0}', 'intro', x #> '{p,1}', 'passos', x #> '{p,2}')
      when x ? 't' then jsonb_build_object('tipo', 'tabela', 'chapeu', x #> '{t,0}', 'titulo', x #> '{t,1}', 'intro', x #> '{t,2}', 'colunas', x #> '{t,3}', 'linhas', x #> '{t,4}', 'leitura', x #> '{t,5}', 'fonte', x #> '{t,6}')
      when x ? 'k' then jsonb_build_object('tipo', 'checklist', 'titulo', x #> '{k,0}', 'itens', x #> '{k,1}')
      when x ? 'tipo' then x - 's' end || jsonb_build_object('secao', x -> 's')) order by o)
    into prontas from jsonb_array_elements(p_paginas) with ordinality z(x, o);
  if exists (select 1 from jsonb_array_elements(prontas) y where y ->> 'titulo' is null or y ->> 'tipo' is null) then
    raise exception 'página sem tipo ou sem título';
  end if;
  return revista_inserir_paginas(p_edicao, pos, prontas);
end $function$;
