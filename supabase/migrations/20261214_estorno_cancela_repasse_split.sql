-- Pendência #667 (14/12): no REEMBOLSO total de uma compra com split, o Asaas estorna o split das carteiras que o
-- receberam (docs.asaas.com, FAQ do split). O estorno cancelava o crédito da comissão (-prod/-coprod) mas deixava o
-- lançamento negativo do repasse ("split-<pag>", "split-coprod-<pag>", "split-rede-<pag>-<user>"): o parceiro ficava
-- com saldo negativo do valor que o Asaas já tinha tirado dele (perdia 2x). Agora o reembolso cancela os repasses junto.
-- CHARGEBACK fica como estava (compra marcada estornado_por='chargeback' antes, por chargeback_compra_produto): a
-- disputa não tira o split da carteira do parceiro, então o débito do repasse continua valendo como acerto.
-- Resto da função idêntico à versão de 20261213t_chargeback_produto_suspende.sql.
create or replace function public.estornar_compra_produto(p_gateway_payment_id text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
  -- Regra de negócio aplicada aqui: comissao.coproducao
declare
  v_n int := 0; v_bonus int := 0; v_lanc int := 0; v_rep int := 0;
  v_like text; v_c record; v_perfil record; v_resta timestamptz; v_cortesia text := null;
  v_a record; v_meses jsonb := '[]'::jsonb; v_chargeback boolean;
begin
  if coalesce(p_gateway_payment_id,'') = '' then return jsonb_build_object('ok',false,'erro','sem_id'); end if;
  v_like := replace(replace(replace(p_gateway_payment_id, '\', '\\'), '%', '\%'), '_', '\_');
  v_chargeback := exists (select 1 from public.compras_produtos
                           where gateway_payment_id = p_gateway_payment_id and estornado_por = 'chargeback');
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
            role_anterior = null, plano_vencimento = now(), plano_ciclo = default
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
  if not v_chargeback then
    with r as (
      update public.saldo_lancamentos set status_antes_estorno = status, status='cancelado'
       where status = 'repassado_split' and status <> 'cancelado'
         and (origem_id = 'split-' || p_gateway_payment_id
              or origem_id = 'split-coprod-' || p_gateway_payment_id
              or origem_id like 'split-rede-' || v_like || '-%')
      returning 1
    ) select count(*) into v_rep from r;
  end if;
  update public.comissoes set status_antes_estorno = status, status='cancelado'
    where gateway_payment_id = p_gateway_payment_id and origem='produto' and status <> 'cancelado';
  for v_a in select distinct (e->>'b')::uuid b, (e->>'c')::date c from jsonb_array_elements(v_meses) e loop
    perform public.coproducao_reconciliar_mes(v_a.b, v_a.c);
  end loop;
  return jsonb_build_object('ok',true,'compras_estornadas',v_n,'bonus_estornados',v_bonus,
                            'lancamentos_cancelados',v_lanc,'repasses_split_cancelados',v_rep,'cortesia',v_cortesia,
                            'meses_coproducao',jsonb_array_length(v_meses));
end; $function$;
