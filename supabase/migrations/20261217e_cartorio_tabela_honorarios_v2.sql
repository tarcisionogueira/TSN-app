-- 17/12 (dono aprovou): tabela de honorários revista pelo custo real pesquisado (emolumentos 2026 SP/BA/RS) e pela
-- faixa de mercado (registro com ITBI: R$ 1.200–3.000 em assessorias). O registro acompanha o custo: as custas do
-- cartório crescem com o valor do imóvel, então o honorário tem duas faixas pelo valor da arrematação.
update regra_negocio set valor = jsonb_build_object(
  'visualizacao', 49, 'inteiro_teor', 89, 'averbacao', 390, 'exigencia_extra', 250,
  'registro', 1500, 'registro_acima_faixa', 1900, 'registro_faixa_valor', 500000)
 where chave = 'cartorio.honorarios';
update regra_negocio set valor = jsonb_build_object('visualizacao', 35, 'inteiro_teor', 85)
 where chave = 'cartorio.custo_estimado';

create or replace function public.cartorio_preco(p_tipo text, p_arrematado_id uuid)
 returns jsonb language plpgsql stable set search_path to 'public' as $function$
declare
  v_hon jsonb; v_est jsonb; v_isenta boolean; v_dono boolean; v_honorario numeric; v_custo numeric; v_valor numeric;
begin
  if p_tipo not in ('visualizacao', 'inteiro_teor', 'averbacao', 'registro', 'exigencia_extra') then
    raise exception 'tipo de serviço de cartório inválido: %', p_tipo;
  end if;
  select valor into v_hon from regra_negocio where chave = 'cartorio.honorarios' and ativo;
  select valor into v_est from regra_negocio where chave = 'cartorio.custo_estimado' and ativo;
  select coalesce((valor->>'ativo')::boolean, false) into v_isenta from regra_negocio where chave = 'cartorio.operacao_do_dono_isenta' and ativo;
  if v_hon is null then raise exception 'regra cartorio.honorarios ausente ou inativa'; end if;
  select coalesce(p.role = 'admin', false), a.valor_arrematacao into v_dono, v_valor
    from arrematados a join perfis p on p.id = a.user_id where a.id = p_arrematado_id;
  v_dono := coalesce(v_dono, false) and coalesce(v_isenta, false);
  v_honorario := case when v_dono then 0
    when p_tipo = 'registro' and v_hon ? 'registro_acima_faixa'
         and coalesce(v_valor, 0) > coalesce((v_hon->>'registro_faixa_valor')::numeric, 'infinity'::numeric)
      then (v_hon->>'registro_acima_faixa')::numeric
    else coalesce((v_hon->>p_tipo)::numeric, 0) end;
  v_custo := case when p_tipo in ('visualizacao', 'inteiro_teor') then coalesce((v_est->>p_tipo)::numeric, 0) else 0 end;
  return jsonb_build_object('tipo', p_tipo, 'isento', v_dono, 'honorario', v_honorario, 'custo_estimado', v_custo,
    'total_agora', case when v_dono then 0 else v_honorario + v_custo end);
end $function$;
