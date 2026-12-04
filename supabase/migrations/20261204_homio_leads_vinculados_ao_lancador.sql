-- 04/12 (dono): todo lead que vem pela Homio (lançamento) fica vinculado ao lançador que conduz a
-- operação — Romualdo José Rocha Cronemberger, conta 60aaf3fc… — e o repasse segue a política
-- de parceiros vigente, SEM regra especial: ele é parceiro como qualquer outro (explorador = só
-- indicação direta, comissao_afiliado_pct do perfil; saque exige KYC, termos vigentes, PJ e NF).
--
-- A regra é DADO (regra_negocio), não código: trocar de lançador ou desligar = editar `valor`.
-- `excluir` = as 3 contas de teste do próprio lançador que entraram pelo funil da Homio
-- (ninguém é indicante de si mesmo). Só sobrescreve upline PADRÃO (indicado_por nulo ou
-- `padrao_dono`): cliente que chegou por link de outro parceiro continua com ele.

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('comercial.lancador_homio',
  jsonb_build_object('ativo', true,
    'upline', '60aaf3fc-a4a1-4e42-9b73-10ae79833f18',
    'excluir', jsonb_build_array('8b80fdfa-691b-46e6-859f-5ffbf037df8f','3fb7645c-582c-4d8a-9a87-eb59fe6f1b27','b334fc20-c0c2-45b9-b6a0-06f583dd2228'),
    'sobrescreve_so', 'padrao_dono'),
  'Lead que entra pela Homio (lançamento) tem como indicante o lançador da operação (dono, 04/12). Repasse pela política de parceiros vigente, sem regra especial. Só troca upline padrão (nulo ou padrao_dono); quem veio por link de outro parceiro fica com ele. indicacao_origem = lancador_homio (desfazer = voltar esses para o dono).',
  array['homio_vincular_lancador'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

-- SECURITY INVOKER de propósito: quem chama é o servidor (service key) ou esta migração. Pelo
-- navegador não adiantaria — o trigger proteger_campos_sensiveis_perfil devolve indicado_por.
create or replace function public.homio_vincular_lancador(p_user uuid)
returns boolean
language plpgsql
set search_path to 'public'
as $function$
declare
  v_regra jsonb;
  v_up uuid;
begin
  select valor into v_regra from public.regra_negocio
   where chave = 'comercial.lancador_homio' and ativo and coalesce((valor->>'ativo')::boolean, true);
  v_up := nullif(v_regra->>'upline', '')::uuid;
  if v_up is null or p_user is null or p_user = v_up then return false; end if;
  if coalesce(v_regra->'excluir', '[]'::jsonb) ? p_user::text then return false; end if;
  if not exists (select 1 from public.perfis where id = v_up and ativo) then return false; end if;
  if public.formaria_ciclo_indicacao(p_user, v_up) then return false; end if;

  update public.perfis
     set indicado_por = v_up, indicacao_origem = 'lancador_homio'
   where id = p_user
     and (indicado_por is null or indicacao_origem = 'padrao_dono')
     and indicado_por is distinct from v_up;
  return found;
end;
$function$;

-- Backfill: os leads que já entraram (307 em 04/12, todos com upline padrão do dono).
select count(*) filter (where public.homio_vincular_lancador(h.user_id)) as vinculados
  from (select distinct user_id from public.homio_leads where user_id is not null) h;
