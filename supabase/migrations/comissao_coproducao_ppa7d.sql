-- Coprodução do PPA7D (dono, 08/12): o coprodutor recebe 30% de TODA venda do produto,
-- sobre a mesma base das demais comissões (valor líquido da tarifa padrão).
-- Venda indicada por ele mesmo: só os 30% (não soma com a comissão de indicação).
-- Venda indicada por outro parceiro: o parceiro recebe a comissão dele e o coprodutor os 30% à parte.
-- Nos demais produtos o coprodutor segue a política padrão (nada muda aqui).

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values (
  'comissao.coproducao',
  jsonb_build_object('produtos', jsonb_build_array(jsonb_build_object(
    'produto_id', '76a935f1-6a1c-4d87-bc20-33b1699db330',
    'produto', 'PPA7D — Pronto para Arrematar em 7 Dias',
    'beneficiario_id', '60aaf3fc-a4a1-4e42-9b73-10ae79833f18',
    'pct', 30)),
    'base', 'liquido_tarifa_padrao',
    'soma_com_indicacao_propria', false),
  'Coprodutor recebe pct de toda venda do produto, sobre o líquido da tarifa padrão. Se ele mesmo indicou, recebe só a coprodução (sem a comissão de indicação); se outro parceiro indicou, os dois recebem.',
  array['coproducao_creditar','confirmar_compra_produto','split_para_compra'],
  true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

-- Comissão de indicação do PPA7D volta à política padrão de cursos (25%).
update public.cursos_admin set comissao_pct = 25 where id = '76a935f1-6a1c-4d87-bc20-33b1699db330';

-- Quem é o coprodutor de um produto (null = produto sem coprodução).
create or replace function public.coprodutor_do_produto(p_produto uuid)
returns table (beneficiario_id uuid, pct numeric)
language sql stable set search_path to 'public'
as $$
  -- Regra de negócio aplicada aqui: comissao.coproducao
  select (e->>'beneficiario_id')::uuid, (e->>'pct')::numeric
    from regra_negocio r, jsonb_array_elements(coalesce(r.valor->'produtos','[]'::jsonb)) e
   where r.chave = 'comissao.coproducao' and r.ativo
     and (e->>'produto_id')::uuid = p_produto
     and coalesce((e->>'pct')::numeric,0) > 0
   limit 1;
$$;

-- Credita a coprodução de uma compra confirmada (idempotente por origem_id).
create or replace function public.coproducao_creditar(p_compra_id uuid, p_base numeric, p_gateway text, p_gateway_payment_id text)
returns jsonb
language plpgsql security invoker set search_path to 'public'
as $$
  -- Regra de negócio aplicada aqui: comissao.coproducao
  -- invoker de propósito: só roda com privilégio dentro de confirmar_compra_produto (definer); direto, a RLS barra.
declare
  v_user uuid; v_prod uuid; v_tipo text; v_benef uuid; v_pct numeric; v_com numeric; v_oid text;
begin
  select user_id, produto_id, produto_tipo into v_user, v_prod, v_tipo from compras_produtos where id = p_compra_id;
  if v_prod is null or coalesce(p_base,0) <= 0 or coalesce(p_gateway_payment_id,'') = '' then
    return jsonb_build_object('ok', false, 'motivo', 'parametros');
  end if;
  select c.beneficiario_id, c.pct into v_benef, v_pct from coprodutor_do_produto(v_prod) c;
  if v_benef is null then return jsonb_build_object('ok', false, 'motivo', 'sem_coproducao'); end if;
  if v_benef = v_user then return jsonb_build_object('ok', false, 'motivo', 'coprodutor_comprou'); end if;

  v_com := round(p_base * v_pct / 100.0, 2);
  v_oid := p_gateway_payment_id || '-coprod';
  if v_com <= 0 or exists (select 1 from saldo_lancamentos where origem_id = v_oid) then
    return jsonb_build_object('ok', true, 'ja_creditado', true);
  end if;

  insert into comissoes (beneficiario_id, cliente_id, tipo, origem, referencia, valor_base, percentual, valor_comissao, competencia, status, gateway_payment_id, gateway)
    values (v_benef, v_user, 'afiliado', 'produto', 'Coprodução ('||v_pct||'%) — venda de '||v_tipo, p_base, v_pct, v_com, current_date, 'pendente', p_gateway_payment_id, p_gateway);
  insert into saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
    values (v_benef, 'comissao_venda', v_com, 'produto', v_oid, 'Coprodução ('||v_pct||'%) — venda de '||v_tipo, 'disponivel');
  return jsonb_build_object('ok', true, 'beneficiario', v_benef, 'pct', v_pct, 'valor', v_com);
end $$;

-- Split Asaas: o coprodutor que indicou não leva split de indicação (recebe só a coprodução).
create or replace function public.split_para_compra(p_compra_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto, comissao.coproducao
declare
  v_c record; v_ref uuid; v_role text; v_wallet text; v_regra jsonb; v_teto numeric; v_est numeric;
begin
  select valor into v_regra from regra_negocio where chave = 'comissao.split_asaas_direto' and ativo;
  if v_regra is null or not coalesce((v_regra->>'ativo')::boolean, true) then return jsonb_build_object('ok', false, 'motivo', 'regra_desligada'); end if;

  select user_id, valor, ref_codigo, coalesce(comissao_pct, 0) pct, produto_id into v_c from compras_produtos where id = p_compra_id;
  if v_c.user_id is null then return jsonb_build_object('ok', false, 'motivo', 'compra_inexistente'); end if;
  if coalesce(v_c.ref_codigo, '') = '' or v_c.pct <= 0 then return jsonb_build_object('ok', false, 'motivo', 'sem_indicante'); end if;

  select id, role into v_ref, v_role from perfis where codigo_indicacao = v_c.ref_codigo and id <> v_c.user_id limit 1;
  if v_ref is null then return jsonb_build_object('ok', false, 'motivo', 'sem_indicante'); end if;
  if exists (select 1 from coprodutor_do_produto(v_c.produto_id) c where c.beneficiario_id = v_ref) then
    return jsonb_build_object('ok', false, 'motivo', 'indicante_e_coprodutor');
  end if;
  select wallet_id into v_wallet from parceiro_split where user_id = v_ref and ativo;
  if coalesce(v_wallet, '') = '' then return jsonb_build_object('ok', false, 'motivo', 'sem_carteira'); end if;

  v_teto := coalesce((regra('saque.teto_sem_nf')->>'valor')::numeric, 2500);
  v_est := round(v_c.valor * v_c.pct / 100.0, 2);
  if v_role not in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual')
     and saque_sacado_na_janela(v_ref) + v_est > v_teto then
    return jsonb_build_object('ok', false, 'motivo', 'teto_mes_sem_plano_pago');
  end if;

  return jsonb_build_object('ok', true, 'wallet_id', v_wallet, 'pct', v_c.pct, 'parceiro_id', v_ref,
                            'valor_estimado', v_est);
end $function$;

CREATE OR REPLACE FUNCTION public.confirmar_compra_produto(p_compra_id uuid, p_gateway text, p_gateway_payment_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Regra de negócio aplicada aqui: produto.concede_plano, produto.order_bump, produto.bonus_e_upsell, comissao.rede_escopo, comissao.split_asaas_direto, comissao.coproducao
declare
  v_user uuid; v_valor numeric; v_status text; v_ref text; v_pct numeric; v_tipo text;
  v_ref_id uuid; v_com numeric; v_oid text; v_prod uuid; v_extras jsonb; v_item jsonb;
  v_concede text; v_meses int; v_bonus jsonb; v_bt text; v_bid uuid; v_bonus_dados int := 0;
  v_grants jsonb := '{}'::jsonb;
  v_k text; v_rank int; v_melhor_rank int := -1;
  v_plano_final text; v_meses_final int; v_ate timestamptz;
  v_rede jsonb;
  v_liquido numeric; v_sem_concessao boolean; v_base numeric; v_split text;
  v_coprod uuid; v_coprod_res jsonb;
  TETO_MESES constant int := 36;
begin
  select user_id, valor, status, ref_codigo, coalesce(comissao_pct,0), produto_tipo, produto_id,
         coalesce(itens_extras,'[]'::jsonb), valor_liquido, coalesce(sem_concessao,false), nullif(split_wallet_id,'')
    into v_user, v_valor, v_status, v_ref, v_pct, v_tipo, v_prod, v_extras, v_liquido, v_sem_concessao, v_split
    from compras_produtos where id = p_compra_id;
  if v_user is null then return jsonb_build_object('ok',false,'erro','compra_inexistente'); end if;
  if v_status = 'ativo' then return jsonb_build_object('ok',true,'ja_ativo',true,'produto_tipo',v_tipo,'produto_id',v_prod,'valor',v_valor); end if;
  if v_status <> 'pendente' then return jsonb_build_object('ok',false,'erro','status_'||v_status); end if;

  update compras_produtos
    set status='ativo', gateway=p_gateway, gateway_payment_id=p_gateway_payment_id, pago_em=now()
    where id = p_compra_id and status='pendente';

  v_base := case when coalesce(v_liquido,0) > 0 then least(v_liquido, v_valor) else v_valor end;
  select c.beneficiario_id into v_coprod from coprodutor_do_produto(v_prod) c;

  if coalesce(v_ref,'') <> '' and v_pct > 0 and coalesce(p_gateway_payment_id,'') <> '' then
    select id into v_ref_id from perfis where codigo_indicacao = v_ref and id <> v_user limit 1;
    if v_ref_id is not null then
      v_com := round(v_base * v_pct / 100.0, 2);
      v_oid := p_gateway_payment_id || '-prod';
      -- coprodutor que indicou recebe só a coprodução (comissao.coproducao)
      if v_com > 0 and v_ref_id is distinct from v_coprod
         and not exists (select 1 from saldo_lancamentos where origem_id = v_oid) then
        if v_split is not null and p_gateway = 'asaas' then
          insert into comissoes (beneficiario_id, cliente_id, tipo, origem, referencia, valor_base, percentual, valor_comissao, competencia, status, gateway_payment_id, gateway)
            values (v_ref_id, v_user, 'afiliado', 'produto', 'Venda de '||v_tipo||' (split Asaas)', v_base, v_pct, v_com, current_date, 'pago', p_gateway_payment_id, p_gateway);
          insert into saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
            values (v_ref_id, 'comissao_venda', v_com, 'produto', v_oid, 'Comissao de venda de '||v_tipo||' (repassada na hora pelo Asaas)', 'repassado_split'),
                   (v_ref_id, 'saque', -v_com, 'produto', 'split-'||p_gateway_payment_id, 'Repasse automatico na conta Asaas (split)', 'repassado_split');
        else
          insert into comissoes (beneficiario_id, cliente_id, tipo, origem, referencia, valor_base, percentual, valor_comissao, competencia, status, gateway_payment_id, gateway)
            values (v_ref_id, v_user, 'afiliado', 'produto', 'Venda de '||v_tipo, v_base, v_pct, v_com, current_date, 'pendente', p_gateway_payment_id, p_gateway);
          insert into saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
            values (v_ref_id, 'comissao_venda', v_com, 'produto', v_oid, 'Comissao de venda de '||v_tipo, 'disponivel');
        end if;
      end if;
      if v_tipo = 'curso' and v_base > 0 then
        v_rede := distribuir_comissao_rede_curso(v_ref_id, v_user, v_base, p_gateway_payment_id);
      end if;
    end if;
  end if;

  -- coprodução: toda venda do produto, com ou sem indicante
  if v_coprod is not null and coalesce(p_gateway_payment_id,'') <> '' and v_base > 0 then
    v_coprod_res := coproducao_creditar(p_compra_id, v_base, p_gateway, p_gateway_payment_id);
  end if;

  if v_tipo = 'curso' then
    select concede_plano, concede_meses, coalesce(bonus_produtos,'[]'::jsonb)
      into v_concede, v_meses, v_bonus from cursos_admin where id = v_prod;
  elsif v_tipo = 'ebook' then
    select concede_plano, concede_meses, coalesce(bonus_produtos,'[]'::jsonb)
      into v_concede, v_meses, v_bonus from ebooks_admin where id = v_prod;
  end if;
  v_bonus := coalesce(v_bonus, '[]'::jsonb);
  if v_sem_concessao then v_concede := null; v_meses := null; end if;

  if jsonb_typeof(v_bonus) = 'array'
     and not exists (select 1 from compras_produtos where id = p_compra_id and via_bonus) then
    for v_item in select * from jsonb_array_elements(v_bonus) loop
      v_bt  := nullif(v_item->>'tipo','');
      begin
        v_bid := (v_item->>'id')::uuid;
      exception when others then v_bid := null;
      end;
      if v_bt is not null and v_bid is not null and v_bid <> v_prod
         and not exists (select 1 from compras_produtos
                          where user_id = v_user and produto_id = v_bid and status = 'ativo') then
        insert into compras_produtos
          (user_id, produto_tipo, produto_id, valor, status, gateway, pago_em, via_bonus, origem_compra_id)
        values
          (v_user, v_bt, v_bid, 0, 'ativo', 'bonus', now(), true, p_compra_id);
        v_bonus_dados := v_bonus_dados + 1;
      end if;
    end loop;
  end if;

  if coalesce(v_concede,'') <> '' and coalesce(v_meses,0) > 0 then
    v_grants := jsonb_set(v_grants, array[v_concede],
                to_jsonb(coalesce((v_grants->>v_concede)::int, 0) + v_meses));
  end if;

  if jsonb_typeof(v_extras) = 'array' then
    for v_item in select * from jsonb_array_elements(v_extras) loop
      v_concede := nullif(v_item->>'concede_plano','');
      begin v_meses := nullif(v_item->>'concede_meses','')::int; exception when others then v_meses := null; end;
      continue when coalesce(v_concede,'') = '' or coalesce(v_meses,0) <= 0;
      v_grants := jsonb_set(v_grants, array[v_concede],
                  to_jsonb(coalesce((v_grants->>v_concede)::int, 0) + v_meses));
    end loop;
  end if;

  for v_k in select jsonb_object_keys(v_grants) loop
    v_rank := case v_k when 'explorador' then 0 when 'top2' then 1
                       when 'assessorado' then 2 when 'clube' then 3 else -1 end;
    continue when v_rank < 0;
    if v_rank > v_melhor_rank then
      v_melhor_rank := v_rank;
      v_plano_final := v_k;
      v_meses_final := (v_grants->>v_k)::int;
    end if;
  end loop;

  if coalesce(v_plano_final,'') <> '' and coalesce(v_meses_final,0) > 0 then
    v_meses_final := least(v_meses_final, TETO_MESES);
    v_ate := conceder_plano_usuario(v_user, v_plano_final, v_meses_final);
    if v_ate is not null then
      update compras_produtos
        set plano_concedido = v_plano_final, plano_concedido_ate = v_ate
        where id = p_compra_id;
    end if;
  end if;

  return jsonb_build_object('ok',true,'ativado',true,'user_id',v_user,
                            'plano_concedido', v_plano_final, 'meses', v_meses_final,
                            'ate', v_ate, 'bonus_concedidos', v_bonus_dados,
                            'produto_tipo', v_tipo, 'produto_id', v_prod, 'valor', v_valor,
                            'base_comissao', v_base, 'split', v_split is not null, 'rede_curso', v_rede,
                            'coproducao', v_coprod_res);
end; $function$;
