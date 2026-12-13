-- #669 (dono, 13/12): "Se saiu da nossa conta, suspende."
-- No Asaas, o chargeback RECEBIDO já bloqueia o valor no saldo: o dinheiro saiu, então a compra de produto
-- continua perdendo o acesso e as comissões na hora. O que faltava: se a loja GANHA a disputa
-- (PAYMENT_AWAITING_CHARGEBACK_REVERSAL), nada devolvia o acesso. Agora a suspensão por disputa é reversível:
--   chargeback_compra_produto  = estorno + marca 'chargeback' (guarda o status anterior de cada crédito)
--   reativar_compra_produto    = só desfaz o que foi suspenso POR DISPUTA (reembolso não volta)

alter table public.compras_produtos  add column if not exists estornado_por text;
alter table public.saldo_lancamentos add column if not exists status_antes_estorno text;
alter table public.comissoes         add column if not exists status_antes_estorno text;

-- estornar_compra_produto: igual ao anterior, mas guarda o status de cada lançamento/comissão antes de cancelar.
CREATE OR REPLACE FUNCTION public.estornar_compra_produto(p_gateway_payment_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Regra de negócio aplicada aqui: comissao.coproducao
declare
  v_n int := 0; v_bonus int := 0; v_lanc int := 0;
  v_like text; v_c record; v_perfil record; v_resta timestamptz; v_cortesia text := null;
  v_a record; v_meses jsonb := '[]'::jsonb;
begin
  if coalesce(p_gateway_payment_id,'') = '' then return jsonb_build_object('ok',false,'erro','sem_id'); end if;
  v_like := replace(replace(replace(p_gateway_payment_id, '\', '\\'), '%', '\%'), '_', '\_');

  for v_c in
    update public.compras_produtos set status='estornado', estornado_por = coalesce(estornado_por, 'estorno')
     where gateway_payment_id = p_gateway_payment_id and status='ativo'
    returning id, user_id, plano_concedido
  loop
    v_n := v_n + 1;
    with b as (
      update public.compras_produtos set status='estornado', estornado_por = coalesce(estornado_por, 'estorno')
       where origem_compra_id = v_c.id and via_bonus and status='ativo' returning 1
    ) select v_bonus + count(*) into v_bonus from b;

    for v_a in
      update public.coproducao_apuracao set estornado_em = now()
       where compra_id = v_c.id and estornado_em is null
      returning beneficiario_id, competencia
    loop
      v_meses := v_meses || jsonb_build_object('b', v_a.beneficiario_id, 'c', v_a.competencia);
    end loop;

    if coalesce(v_c.plano_concedido,'') <> '' then
      select role, role_anterior, plano_ciclo into v_perfil from public.perfis where id = v_c.user_id for update;
      if v_perfil.plano_ciclo = 'cortesia'
         and v_perfil.role in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual') then
        select max(plano_concedido_ate) into v_resta from public.compras_produtos
         where user_id = v_c.user_id and status = 'ativo' and coalesce(plano_concedido,'') <> ''
           and plano_concedido_ate > now();
        if v_resta is not null then
          update public.perfis set plano_vencimento = v_resta where id = v_c.user_id;
          v_cortesia := 'encurtada';
        else
          update public.perfis set
            role = coalesce(nullif(role_anterior,''), 'explorador'),
            role_anterior = null,
            plano_vencimento = now(),
            plano_ciclo = default
           where id = v_c.user_id;
          v_cortesia := 'revogada';
        end if;
      else
        v_cortesia := 'mantida_plano_pago';
      end if;
    end if;
  end loop;

  with l as (
    update public.saldo_lancamentos set status_antes_estorno = status, status='cancelado'
     where (origem_id = p_gateway_payment_id || '-prod' or origem_id like v_like || '-prod-%'
            or origem_id = p_gateway_payment_id || '-coprod' or origem_id like v_like || '-coprod-%')
       and status <> 'cancelado' returning 1
  ) select count(*) into v_lanc from l;
  update public.comissoes set status_antes_estorno = status, status='cancelado'
    where gateway_payment_id = p_gateway_payment_id and origem='produto' and status <> 'cancelado';

  for v_a in select distinct (e->>'b')::uuid b, (e->>'c')::date c from jsonb_array_elements(v_meses) e loop
    perform public.coproducao_reconciliar_mes(v_a.b, v_a.c);
  end loop;

  return jsonb_build_object('ok',true,'compras_estornadas',v_n,'bonus_estornados',v_bonus,
                            'lancamentos_cancelados',v_lanc,'cortesia',v_cortesia,'meses_coproducao',jsonb_array_length(v_meses));
end; $function$;

-- Chargeback: o mesmo estorno, marcado como suspensão por disputa (é o que permite reativar).
CREATE OR REPLACE FUNCTION public.chargeback_compra_produto(p_gateway_payment_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_r jsonb; v_ids uuid[];
begin
  if coalesce(p_gateway_payment_id,'') = '' then return jsonb_build_object('ok',false,'erro','sem_id'); end if;
  select array_agg(id) into v_ids from public.compras_produtos
   where gateway_payment_id = p_gateway_payment_id and status = 'ativo';
  -- marca ANTES do estorno, para o coalesce do estorno manter 'chargeback'
  update public.compras_produtos set estornado_por = 'chargeback'
   where id = any(coalesce(v_ids, '{}')) or (origem_compra_id = any(coalesce(v_ids, '{}')) and via_bonus and status = 'ativo');
  v_r := public.estornar_compra_produto(p_gateway_payment_id);
  return v_r || jsonb_build_object('suspensa_por_disputa', true);
end; $function$;

-- Disputa GANHA: devolve só o que a disputa suspendeu. Reembolso ('estorno') nunca volta por aqui.
CREATE OR REPLACE FUNCTION public.reativar_compra_produto(p_gateway_payment_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_n int := 0; v_bonus int := 0; v_lanc int := 0; v_com int := 0;
  v_like text; v_c record; v_a record; v_meses jsonb := '[]'::jsonb; v_cortesia int := 0;
begin
  if coalesce(p_gateway_payment_id,'') = '' then return jsonb_build_object('ok',false,'erro','sem_id'); end if;
  v_like := replace(replace(replace(p_gateway_payment_id, '\', '\\'), '%', '\%'), '_', '\_');

  for v_c in
    update public.compras_produtos set status='ativo', estornado_por = null
     where gateway_payment_id = p_gateway_payment_id and status='estornado' and estornado_por = 'chargeback'
    returning id, user_id, plano_concedido
  loop
    v_n := v_n + 1;
    with b as (
      update public.compras_produtos set status='ativo', estornado_por = null
       where origem_compra_id = v_c.id and via_bonus and status='estornado' and estornado_por = 'chargeback' returning 1
    ) select v_bonus + count(*) into v_bonus from b;
    for v_a in
      update public.coproducao_apuracao set estornado_em = null
       where compra_id = v_c.id and estornado_em is not null
      returning beneficiario_id, competencia
    loop
      v_meses := v_meses || jsonb_build_object('b', v_a.beneficiario_id, 'c', v_a.competencia);
    end loop;
    -- plano de cortesia que a compra dava: não é recriado sozinho (role/vencimento dependem do resto do perfil)
    if coalesce(v_c.plano_concedido,'') <> '' then v_cortesia := v_cortesia + 1; end if;
  end loop;

  if v_n = 0 then return jsonb_build_object('ok',true,'compras_reativadas',0); end if;

  with l as (
    update public.saldo_lancamentos set status = status_antes_estorno, status_antes_estorno = null
     where (origem_id = p_gateway_payment_id || '-prod' or origem_id like v_like || '-prod-%'
            or origem_id = p_gateway_payment_id || '-coprod' or origem_id like v_like || '-coprod-%')
       and status = 'cancelado' and status_antes_estorno is not null returning 1
  ) select count(*) into v_lanc from l;
  with c as (
    update public.comissoes set status = status_antes_estorno, status_antes_estorno = null
     where gateway_payment_id = p_gateway_payment_id and origem='produto'
       and status = 'cancelado' and status_antes_estorno is not null returning 1
  ) select count(*) into v_com from c;

  for v_a in select distinct (e->>'b')::uuid b, (e->>'c')::date c from jsonb_array_elements(v_meses) e loop
    perform public.coproducao_reconciliar_mes(v_a.b, v_a.c);
  end loop;

  return jsonb_build_object('ok',true,'compras_reativadas',v_n,'bonus_reativados',v_bonus,
    'lancamentos_restaurados',v_lanc,'comissoes_restauradas',v_com,'cortesia_a_revisar',v_cortesia);
end; $function$;

revoke all on function public.chargeback_compra_produto(text) from public, anon, authenticated;
revoke all on function public.reativar_compra_produto(text) from public, anon, authenticated;
