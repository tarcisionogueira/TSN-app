-- 22/12: mesmas funções da 20261222a, agora citando no corpo as regras que delegam a cartorio_isento_honorario()
-- (auditoria_regras_negocio procura a chave no corpo de quem está em aplicada_por).
create or replace function public.cartorio_preco(p_tipo text, p_arrematado_id uuid)
 returns jsonb language plpgsql stable set search_path to 'public' as $function$
declare
  v_hon jsonb; v_est jsonb; v_dono boolean; v_honorario numeric; v_custo numeric; v_valor numeric; v_user uuid; v_no_boleto boolean;
begin
  if p_tipo not in ('visualizacao', 'inteiro_teor', 'averbacao', 'registro', 'exigencia_extra') then
    raise exception 'tipo de serviço de cartório inválido: %', p_tipo;
  end if;
  select valor into v_hon from regra_negocio where chave = 'cartorio.honorarios' and ativo;
  select valor into v_est from regra_negocio where chave = 'cartorio.custo_estimado' and ativo;
  select coalesce(valor = 'true'::jsonb, false) into v_no_boleto from regra_negocio where chave = 'cartorio.custas_no_boleto_onr' and ativo;
  if v_hon is null then raise exception 'regra cartorio.honorarios ausente ou inativa'; end if;
  select a.user_id, a.valor_arrematacao into v_user, v_valor from arrematados a where a.id = p_arrematado_id;
  -- Regras 'cartorio.isentos_honorario' e 'cartorio.operacao_do_dono_isenta': avaliadas em cartorio_isento_honorario().
  -- Arremate sem dono legível NÃO vira isento (era assim antes; "sem cliente = estudo" vale só para o lote).
  v_dono := v_user is not null and public.cartorio_isento_honorario(v_user);
  v_honorario := case when v_dono then 0
    when p_tipo = 'registro' and v_hon ? 'registro_acima_faixa'
         and coalesce(v_valor, 0) > coalesce((v_hon->>'registro_faixa_valor')::numeric, 'infinity'::numeric)
      then (v_hon->>'registro_acima_faixa')::numeric
    else coalesce((v_hon->>p_tipo)::numeric, 0) end;
  v_custo := case when p_tipo in ('visualizacao', 'inteiro_teor') then coalesce((v_est->>p_tipo)::numeric, 0) else 0 end;
  return jsonb_build_object('tipo', p_tipo, 'isento', v_dono, 'honorario', v_honorario, 'custo_estimado', v_custo,
    'custas_no_boleto_onr', coalesce(v_no_boleto, false) and p_tipo in ('visualizacao', 'inteiro_teor'),
    'total_agora', case when v_dono then 0
                        when coalesce(v_no_boleto, false) and p_tipo in ('visualizacao', 'inteiro_teor') then v_honorario
                        else v_honorario + v_custo end);
end $function$;

create or replace function public.cartorio_preco_cliente(p_tipo text, p_cliente_id uuid)
 returns jsonb language plpgsql stable set search_path to 'public' as $function$
declare
  v_hon jsonb; v_est jsonb; v_dono boolean; v_honorario numeric; v_custo numeric; v_no_boleto boolean;
begin
  if p_tipo not in ('visualizacao', 'inteiro_teor', 'averbacao', 'registro', 'exigencia_extra') then
    raise exception 'tipo de serviço de cartório inválido: %', p_tipo;
  end if;
  select valor into v_hon from regra_negocio where chave = 'cartorio.honorarios' and ativo;
  select valor into v_est from regra_negocio where chave = 'cartorio.custo_estimado' and ativo;
  select coalesce(valor = 'true'::jsonb, false) into v_no_boleto from regra_negocio where chave = 'cartorio.custas_no_boleto_onr' and ativo;
  if v_hon is null then raise exception 'regra cartorio.honorarios ausente ou inativa'; end if;
  -- Regras 'cartorio.isentos_honorario' e 'cartorio.operacao_do_dono_isenta': avaliadas em cartorio_isento_honorario().
  v_dono := public.cartorio_isento_honorario(p_cliente_id);
  v_honorario := case when v_dono then 0 else coalesce((v_hon->>p_tipo)::numeric, 0) end;
  v_custo := case when p_tipo in ('visualizacao', 'inteiro_teor') then coalesce((v_est->>p_tipo)::numeric, 0) else 0 end;
  return jsonb_build_object('tipo', p_tipo, 'isento', v_dono, 'honorario', v_honorario, 'custo_estimado', v_custo,
    'custas_no_boleto_onr', coalesce(v_no_boleto, false) and p_tipo in ('visualizacao', 'inteiro_teor'),
    'total_agora', case when v_dono then 0
                        when coalesce(v_no_boleto, false) and p_tipo in ('visualizacao', 'inteiro_teor') then v_honorario
                        else v_honorario + v_custo end);
end $function$;
