-- #655 (14/12): anexos_expirados levava ~15-20 s por chamada (193 chamadas do limpar-documentos-cron no período).
-- As junções por storage_path não usavam os índices PARCIAIS (… WHERE storage_path IS NOT NULL) de imovel_anexos e
-- documento_espelho: o planejador não deduz o predicado da igualdade da junção. Repetir `is not null` explícito libera
-- o índice. E o filtro final virou contagem por caminho (ver comentário no corpo). Regra e resultado idênticos.
create or replace function public.anexos_expirados(p_limite integer default 100)
 returns table(id uuid, storage_path text)
 language sql
 stable security definer
 set search_path to 'public'
 set statement_timeout to '60s'
as $function$
  -- aplica a regra de negocio: acervo.leilao_encerrado (praca mais futura, nao a 1a)
  with c as materialized (
    select a.id, a.storage_path, a.imovel_id
      from public.imovel_anexos a
      left join public.imoveis_leilao i on i.id = a.imovel_id
     where a.storage_path is not null
       and a.storage_path not like 'email/%'
       and a.arrematado = false
       and case
             when i.id is null then a.criado_em::date <= (current_date - 5)
             when i.modalidade = 'venda_direta' then coalesce(i.ativo, true) = false
             when i.resultado_leilao in ('sem_lance','indeterminado')
               then public.leilao_encerrado(i.modalidade, i.data_leilao, i.data_leilao_2, current_date - 15)
             else (public.leilao_encerrado(i.modalidade, i.data_leilao, i.data_leilao_2, current_date - 1)
                   or coalesce(i.ativo, true) = false)
           end
       and not (
             exists (select 1 from public.analises_mercado    m where m.imovel_id::text = a.imovel_id::text)
         and exists (select 1 from public.analises_documental d where d.imovel_id::text = a.imovel_id::text)
         and exists (select 1 from public.analises_laudo      l where l.imovel_id::text = a.imovel_id::text)
       )
  ),
  p as materialized (select distinct c.storage_path from c),
  uso_ativo as materialized (
    select b.storage_path, b.id as anexo_id, null::uuid as imovel_id
      from p
      join public.imovel_anexos b on b.storage_path = p.storage_path and b.storage_path is not null
      join public.imoveis_leilao ib on ib.id = b.imovel_id and coalesce(ib.ativo, false)
    union all
    select e.storage_path, null::uuid, e.imovel_id
      from p
      join public.documento_espelho e on e.storage_path = p.storage_path and e.storage_path is not null and e.status = 'copiado'
      join public.imoveis_leilao ie on ie.id = e.imovel_id and coalesce(ie.ativo, false)
  ),
  -- "existe OUTRO uso ativo do mesmo arquivo" como contagem por caminho menos o próprio — junções por igualdade (hash),
  -- em vez do NOT EXISTS com `<>`, que varria uso_ativo inteiro para cada candidato (6.491 × ~11 mil em 14/12).
  ua as materialized (select u.storage_path, count(distinct u.anexo_id) n from uso_ativo u where u.anexo_id is not null group by 1),
  ui as materialized (select u.storage_path, count(distinct u.imovel_id) n from uso_ativo u where u.imovel_id is not null group by 1),
  ma as materialized (select distinct u.storage_path, u.anexo_id from uso_ativo u where u.anexo_id is not null),
  mi as materialized (select distinct u.storage_path, u.imovel_id from uso_ativo u where u.imovel_id is not null)
  select c.id, c.storage_path
    from c
    left join ua on ua.storage_path = c.storage_path
    left join ui on ui.storage_path = c.storage_path
    left join ma on ma.storage_path = c.storage_path and ma.anexo_id = c.id
    left join mi on mi.storage_path = c.storage_path and mi.imovel_id = c.imovel_id
   where coalesce(ua.n, 0) - (ma.anexo_id is not null)::int = 0
     and coalesce(ui.n, 0) - (mi.imovel_id is not null)::int = 0
   limit greatest(1, least(coalesce(p_limite, 100), 500))
$function$;
