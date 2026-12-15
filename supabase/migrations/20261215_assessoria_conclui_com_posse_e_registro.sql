-- 15/12 (dono): "a conclusão se dá quando se tem a imissão de posse do imóvel e o registro dele".
-- Substitui a regra de 29/08 (carta + matrícula registrada ANEXADAS). A prova passa a ser o caso do mesmo
-- cliente e imóvel com casos.posse_em E casos.registro_em (data que só admin/analista grava, api/marcar-posse.js).
-- `aguardando_conferencia` agora = matrícula registrada anexada e o caso ainda sem a data do registro.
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

-- A data do registro agora conclui serviço pago: pela tela/API direta, só admin e analista a alteram.
create or replace function public.casos_protege_atribuicao()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if auth.role() = 'service_role' or public.app_role() = 'admin' then
    return new;
  end if;
  new.acompanhamento_para           := old.acompanhamento_para;
  new.acompanhamento_cc             := old.acompanhamento_cc;
  new.acompanhamento_liberado_em    := old.acompanhamento_liberado_em;
  new.acompanhamento_assunto        := old.acompanhamento_assunto;
  new.acompanhamento_intervalo_dias := old.acompanhamento_intervalo_dias;
  if public.app_role() is distinct from 'analista' then
    new.registro_em := old.registro_em;
  end if;
  if public.app_role() in ('analista','advogado') then
    return new;
  end if;
  new.cliente_id  := old.cliente_id;
  new.analista_id := old.analista_id;
  new.advogado_id := old.advogado_id;
  return new;
end $function$;

insert into public.regra_negocio (chave, valor, descricao, ativo, aplicada_por) values
 ('assessoria.encerramento',
  '{"criterio":"posse_e_registro","campos":["casos.posse_em","casos.registro_em"],"exige_imovel_vinculado":true,"prazo_e_teto_nao_conclusao":true}'::jsonb,
  'A assessoria CONCLUI com a imissao de posse E o registro do imovel, em qualquer ordem (decisao do dono, 15/12; substitui a de 29/08, que bastava anexar carta + matricula registrada). A prova e o caso do mesmo cliente e imovel com casos.posse_em e casos.registro_em; a data do registro so a equipe informa. Faltando um dos dois segue em andamento. Documento anexado nao conclui sozinho. O prazo de acesso_meses segue como TETO administrativo. Concluida, o cliente volta ao plano base e continua listado em Concluidas na tela Assessorados.',
  true, array['concluir_assessorias_entregues'])
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, aplicada_por = excluded.aplicada_por;

update public.regra_negocio
   set descricao = replace(descricao, '(carta + matrícula registrada)', '(posse + registro do imóvel)')
 where chave = 'assessoria.inclui_pro';
