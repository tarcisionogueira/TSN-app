-- 15/12 (dono): quem conclui um imóvel e ainda tem outro PAGO e não arrematado continua Assessorado.
-- Saldo = imóveis contratados menos os já arrematados. Contratados = o maior entre (cobranças avulsas pagas +
-- contratos isentos de app_config) e as assinaturas de assessoria ativas/concluídas: as duas fontes podem
-- descrever o mesmo contrato, por isso não se somam. SECURITY INVOKER: só serve a quem já lê as tabelas.
create or replace function public.assessoria_saldo_contratado(p_user uuid)
 returns integer
 language sql
 stable
 set search_path to 'public'
as $function$
  select greatest(0,
    greatest(
      coalesce((select sum(x.imoveis) from public.assessoria_imoveis_contratados(array[p_user]) x), 0)
      + coalesce((select sum(coalesce(nullif(e->>'imoveis','')::int, 1))
                    from app_config g, jsonb_array_elements(g.value::jsonb) e
                   where g.key = 'assessoria_contratos_isentos' and e->>'id' = p_user::text), 0),
      (select count(*) from plano_assinaturas a
        where a.user_id = p_user and a.plano_key = 'assessorado' and a.status in ('ativo','concluido'))
    )
    - (select count(*) from casos c
        where c.cliente_id = p_user and (c.arrematado_em is not null or c.posse_em is not null or c.registro_em is not null))
  )::int
$function$;

create or replace function public.concluir_assessorias_entregues(p_limite integer default 200)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_n int := 0; v_ids uuid[]; v_users jsonb; v_aguardando jsonb;
begin
  -- APLICA regra_negocio['assessoria.encerramento'] e regra_negocio['assessoria.inclui_pro'] —
  -- as chaves são citadas aqui de propósito (auditoria_regras_negocio procura a menção).
  with prontas as (
    select a.id
      from plano_assinaturas a
     where a.status = 'ativo'
       and a.plano_key = 'assessorado'
       and a.imovel_id is not null
       and exists (select 1 from casos c
                    where c.cliente_id = a.user_id and c.imovel_id::text = a.imovel_id::text
                      and c.posse_em is not null and c.registro_em is not null)
     limit p_limite
  ), u as (
    update plano_assinaturas a
       set status = 'concluido',
           acesso_fim = now(),
           notas_admin = concat_ws(' | ', a.notas_admin,
             'concluida automaticamente: posse e registro informados no caso do imovel ' || a.imovel_id)
      from prontas p where a.id = p.id
    returning a.id, a.user_id
  )
  select count(*), array_agg(id),
         coalesce(jsonb_agg(distinct user_id) filter (where user_id is not null), '[]'::jsonb)
    into v_n, v_ids, v_users
    from u;

  with alvo as (
    select p.id,
           case when p.mp_preapproval_id is not null
                  or (p.plano_vencimento is not null and p.plano_vencimento >= current_date)
                then 'top2' else 'explorador' end as novo
      from perfis p
     where p.id in (select (jsonb_array_elements_text(v_users))::uuid)
       and p.role like 'assessorado%'
       and not exists (select 1 from plano_assinaturas o
                        where o.user_id = p.id and o.status = 'ativo' and o.plano_key = 'assessorado')
       and public.assessoria_saldo_contratado(p.id) = 0
  ), r as (
    update perfis p set role = alvo.novo
      from alvo where p.id = alvo.id
    returning p.id, p.role
  )
  select coalesce(jsonb_agg(jsonb_build_object('user_id', id, 'role', role)), '[]'::jsonb)
    into v_users from r;

  select coalesce(jsonb_agg(jsonb_build_object('assinatura_id', a.id, 'user_id', a.user_id, 'imovel_id', a.imovel_id)), '[]'::jsonb)
    into v_aguardando
    from plano_assinaturas a
   where a.status = 'ativo' and a.plano_key = 'assessorado' and a.imovel_id is not null
     and exists (select 1 from imovel_anexos x where x.imovel_id = a.imovel_id and x.tipo = 'matricula_registrada' and x.storage_path is not null)
     and not exists (select 1 from casos c where c.cliente_id = a.user_id and c.imovel_id::text = a.imovel_id::text and c.registro_em is not null);

  return jsonb_build_object('concluidas', coalesce(v_n, 0), 'ids', coalesce(v_ids, '{}'),
                            'usuarios', v_users, 'aguardando_conferencia', v_aguardando);
end $function$;

update public.regra_negocio
   set descricao = descricao || ' Quem ainda tem imovel pago e nao arrematado continua assessorado (assessoria_saldo_contratado; dono, 15/12).'
 where chave = 'assessoria.encerramento' and descricao not like '%assessoria_saldo_contratado%';
