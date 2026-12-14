-- ESCOPO DO ATENDENTE NAS FUNÇÕES DO ATENDIMENTO (14/12, fatia 3 da arena).
-- A RLS de `chamados` já limita o consultor (Romualdo) a curioso/explorador/outro e o analista a
-- investidor/assessorado/clube/interno. Mas dossie_do_chamado, wa_perfil_do_chamado, wa_perfil_historico_do_chamado e
-- wa_situacao_do_chamado são SECURITY DEFINER e só conferiam o PAPEL: qualquer consultor que tivesse o id de um
-- chamado de cliente do Club abria o dossiê inteiro (capital, cidades, inscrições, atividade). Esta função repete,
-- no servidor, a regra da política `chamados_select_consolidada` + `chamados_atendente_designado_le`.
-- ⚠️ Mudou a política de SELECT de `chamados`? Mude esta função junto — são a mesma regra em dois lugares.
create or replace function public.atendente_ve_chamado(p_chamado uuid)
returns boolean
language sql stable security definer set search_path to 'public', 'pg_temp'
as $$
  select exists (
    select 1 from chamados c
     where c.id = p_chamado
       and (
         public.app_role() = 'admin'
         or (public.app_role() = 'consultor' and coalesce(c.segmento, case when c.user_id is null then 'curioso' else 'outro' end)
               = any (array['curioso','explorador','outro']))
         or (public.app_role() = 'analista' and coalesce(c.segmento, case when c.user_id is null then 'curioso' else 'outro' end)
               = any (array['investidor','assessorado','clube','interno']))
         or (c.atendente_id = auth.uid() and public.app_role() = any (array['analista','consultor','advogado']))
         or (c.lead_id is not null and exists (select 1 from sdr_leads l where l.id = c.lead_id and l.consultor_id = auth.uid()))
       ))
$$;
revoke all on function public.atendente_ve_chamado(uuid) from public, anon;
grant execute on function public.atendente_ve_chamado(uuid) to authenticated;

create or replace function public.wa_perfil_do_chamado(p_chamado uuid)
returns table(telefone text, perfil_lead text, interesse text, perfil_em timestamptz, anuncio text, optout_em timestamptz, ia_pausada_ate timestamptz)
language sql stable security definer set search_path to 'public'
as $$
  select w.telefone, w.perfil_lead, w.interesse, w.perfil_em, w.origem->>'headline', w.optout_em, w.ia_pausada_ate
    from wa_conversas w
   where w.chamado_id = p_chamado
     and exists (select 1 from perfis p where p.id = auth.uid() and p.role in ('admin','analista','consultor'))
     and public.atendente_ve_chamado(p_chamado)
   limit 1
$$;

create or replace function public.wa_perfil_historico_do_chamado(p_chamado uuid)
returns table(registrado_em timestamptz, perfil_lead text, interesse text, campos jsonb)
language sql stable security definer set search_path to 'public'
as $$
  select h.registrado_em, h.perfil_lead, h.interesse, h.campos
    from public.wa_perfil_historico h
   where h.telefone in (select w.telefone from public.wa_conversas w where w.chamado_id = p_chamado)
     and exists (select 1 from public.perfis p where p.id = auth.uid() and p.role in ('admin', 'analista', 'consultor'))
     and public.atendente_ve_chamado(p_chamado)
   order by h.registrado_em desc
   limit 200;
$$;

create or replace function public.wa_situacao_do_chamado(p_chamado uuid)
returns jsonb
language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object(
           'canal', w.canal,
           'ultima_msg_deles_em', w.ultima_msg_deles_em,
           'ia_pausada_ate', w.ia_pausada_ate,
           'optout_em', w.optout_em,
           'ultima_recebida', (select jsonb_build_object('criado_em', m.criado_em, 'status', m.resposta_status, 'erro', m.resposta_erro)
                                 from wa_mensagens m
                                where m.telefone = w.telefone and m.direcao = 'recebida'
                                order by m.criado_em desc limit 1))
    from wa_conversas w
   where w.chamado_id = p_chamado
     and exists (select 1 from perfis p where p.id = auth.uid() and p.role in ('admin','analista','consultor'))
     and public.atendente_ve_chamado(p_chamado)
   limit 1
$$;

-- dossie_do_chamado é longa (20261212*): troca SÓ a porta de entrada, e falha alto se o texto esperado sumiu
-- (replace que não acha nada recriaria a função igual, calada — a forma nº 3 dentro da migração).
do $do$
declare
  v_def text := pg_get_functiondef('public.dossie_do_chamado(uuid)'::regprocedure);
  v_old text := $t$if not exists (select 1 from perfis p where p.id = auth.uid() and p.role in ('admin', 'analista', 'consultor')) then$t$;
  v_new text := $t$if not exists (select 1 from perfis p where p.id = auth.uid() and p.role in ('admin', 'analista', 'consultor'))
     or not public.atendente_ve_chamado(p_chamado) then$t$;
begin
  if position('atendente_ve_chamado' in v_def) > 0 then return; end if;   -- já aplicada
  if position(v_old in v_def) = 0 then raise exception 'dossie_do_chamado mudou: porta de entrada não encontrada'; end if;
  execute replace(v_def, v_old, v_new);
end
$do$;
