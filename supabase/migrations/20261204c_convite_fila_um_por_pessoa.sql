-- 04/12: o mesmo leiloeiro com 2 e-mails na junta receberia 2 convites (5 casos). Fica o primeiro; os outros
-- viram 'descartado' com o motivo. Função pontual (create or replace) para não depender de UPDATE solto.
create or replace function pg_temp.convite_um_por_pessoa() returns int language sql as $$
  with d as (select id from (select id, row_number() over (partition by lower(nome) order by id) rn
                               from public.convite_leiloeiro_fila where status = 'pendente') x where rn > 1)
  update public.convite_leiloeiro_fila f set status = 'descartado', erro = 'mesmo leiloeiro com outro e-mail na fila'
    from d where f.id = d.id returning 1
$$;
select count(*) from (select pg_temp.convite_um_por_pessoa()) x;
