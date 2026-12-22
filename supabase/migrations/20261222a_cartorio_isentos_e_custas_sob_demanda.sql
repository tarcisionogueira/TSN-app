-- Matrícula SOB DEMANDA (22/12, dono): o saldo do convênio da ONR fica zerado; cada pedido gera o boleto de crédito
-- e ele vai por e-mail à pessoa vinculada, que paga direto e responde com o comprovante. Consequências no preço:
--  (1) as custas da matrícula NÃO entram mais na cobrança da BidPro (vão no boleto da ONR) → total_agora = honorário;
--  (2) isenção de honorário por LISTA de contas (dado, não código): o dono, Fernanda, Neuma de Souza Nogueira,
--      Tiago Alves de Araujo e Tiago Alves de Araujo Junior. Qualquer outro terceiro paga honorário.
--      Os dois Tiagos ficam fora da lista até o dono confirmar QUAL conta é de cada um (há duas "Tiago Alves").
--  Sem cliente (estudo do dono) continua isento.

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('cartorio.isentos_honorario',
  jsonb_build_object('perfis', jsonb_build_array(
    '92c713f3-1f1a-4758-bab2-32e6c83da433',  -- Tarcisio de Souza Nogueira de Araujo (dono)
    '49ccf135-0197-4bd3-b1b9-20ae751901d0',  -- Fernanda Oliveira
    'b93b2411-42ee-4f3a-bb69-63edb6257251'   -- Neuma Nogueira
  ), 'pendente_confirmar', jsonb_build_array('Tiago Alves de Araujo', 'Tiago Alves de Araujo Junior')),
  'Serviço de cartório sem honorário para estas contas (dono, 22/12). Qualquer outra pessoa vinculada paga honorário; as custas sempre vão no boleto da ONR.',
  array['cartorio_preco', 'cartorio_preco_cliente'], true)
on conflict (chave) do nothing; -- ajuste posterior da lista: editar a linha da regra (dado), não esta migração

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('cartorio.custas_no_boleto_onr', 'true'::jsonb,
  'Matrícula: as custas (ONR + cartório) vão no boleto de crédito da ONR, pago direto pela pessoa vinculada; a cobrança BidPro leva só o honorário (dono, 22/12).',
  array['cartorio_preco', 'cartorio_preco_cliente'], true)
on conflict (chave) do nothing;

create or replace function public.cartorio_isento_honorario(p_perfil uuid)
 returns boolean language sql stable set search_path to 'public' as $$
  select p_perfil is null
      or exists (select 1 from regra_negocio r where r.chave = 'cartorio.isentos_honorario' and r.ativo
                   and r.valor->'perfis' ? p_perfil::text)
      or (coalesce((select (valor->>'ativo')::boolean from regra_negocio where chave = 'cartorio.operacao_do_dono_isenta' and ativo), false)
          and exists (select 1 from perfis p where p.id = p_perfil and p.role = 'admin'));
$$;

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
