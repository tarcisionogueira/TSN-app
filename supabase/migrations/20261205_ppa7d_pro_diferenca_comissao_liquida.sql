-- 05/12 (dono): duas regras novas de produto.
-- (1) INVESTIDOR PRO PAGA A DIFERENÇA. Curso que CONCEDE o plano que a pessoa já tem (ex.: PPA7D
--     concede 3 meses de Investidor Pro) deixa de ser bloqueado ('plano_ja_superior'): o assinante
--     paga o preço menos o valor dos meses que ele já paga na assinatura, NÃO recebe os meses (segue
--     pagando a mensalidade normal) e fica com o curso. Plano ACIMA do concedido continua bloqueado.
--     De quebra, o Investidor Pro deixa de receber `ja_tem` em CURSO pago (regra de 13/09: Pro paga
--     curso com `desconto_investidor_pro_pct`, que até aqui só a TELA aplicava — o servidor
--     respondia "já tem", sem liberar nada). E-book segue grátis para o Pro.
-- (2) COMISSÃO DE PRODUTO SOBRE O LÍQUIDO. O webhook grava `valor_liquido` (o que o gateway de fato
--     repassou) antes de confirmar; a base da comissão é o menor entre líquido e preço — o juro do
--     cartão parcelado é financiamento e não comissiona. Sem líquido gravado, vale o preço (como antes).
alter table public.compras_produtos
  add column if not exists valor_liquido numeric,
  add column if not exists sem_concessao boolean not null default false;

CREATE OR REPLACE FUNCTION public.comprar_produto_iniciar(p_user_id uuid, p_produto_tipo text, p_produto_id uuid, p_ref text DEFAULT NULL::text, p_extras jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Regra de negócio aplicada aqui: produto.order_bump, produto.janela_oferta,
  -- produto.concede_plano, comissao.atribuicao_produto
declare
  v_titulo text; v_preco numeric; v_com numeric; v_ativo boolean; v_gratis text[];
  v_role text; v_ref_cod text; v_compra_id uuid; v_bumps jsonb; v_upsell jsonb; v_ofertas jsonb;
  v_item jsonb; v_et text; v_eid uuid; v_epreco numeric; v_eativo boolean;
  v_desc numeric; v_cobrado numeric; v_extras_ok jsonb := '[]'::jsonb; v_total numeric;
  v_vig jsonb; v_oferta jsonb; v_ep text; v_em int;
  v_concede_plano_principal text; v_rank_produto int; v_rank_atual int;
  v_concede_meses int; v_desc_pro numeric := 0; v_sem_concessao boolean := false; v_mensal numeric;
begin
  if p_user_id is null then return jsonb_build_object('ok',false,'erro','sem_usuario'); end if;
  if p_produto_tipo not in ('ebook','curso') then return jsonb_build_object('ok',false,'erro','tipo'); end if;

  if p_produto_tipo = 'ebook' then
    select titulo, coalesce(comissao_pct,0), coalesce(ativo,false), coalesce(planos_gratis,'{}'), coalesce(bump_produtos,'[]'::jsonb), coalesce(upsell_produtos,'[]'::jsonb), nullif(concede_plano,''), concede_meses
      into v_titulo, v_com, v_ativo, v_gratis, v_bumps, v_upsell, v_concede_plano_principal, v_concede_meses from ebooks_admin where id = p_produto_id;
  else
    select titulo, coalesce(comissao_pct,0), coalesce(ativo,false), coalesce(planos_gratis,'{}'), coalesce(bump_produtos,'[]'::jsonb), coalesce(upsell_produtos,'[]'::jsonb), nullif(concede_plano,''), concede_meses, coalesce(desconto_investidor_pro_pct,0)
      into v_titulo, v_com, v_ativo, v_gratis, v_bumps, v_upsell, v_concede_plano_principal, v_concede_meses, v_desc_pro from cursos_admin where id = p_produto_id;
  end if;
  v_ofertas := coalesce(v_bumps,'[]'::jsonb) || coalesce(v_upsell,'[]'::jsonb);

  if v_titulo is null or not v_ativo then return jsonb_build_object('ok',false,'erro','indisponivel'); end if;

  v_vig := produto_preco_vigente(p_produto_tipo, p_produto_id);
  v_preco := coalesce((v_vig->>'preco')::numeric, 0);
  if v_preco <= 0 then return jsonb_build_object('ok',false,'erro','gratuito'); end if;

  select coalesce(role,'explorador') into v_role from perfis where id = p_user_id;
  v_role := coalesce(v_role,'explorador');

  -- Regra produto.concede_plano: plano ACIMA do concedido -> oferta não se aplica (bloqueia).
  -- MESMO plano (05/12, dono): curso paga a DIFERENÇA (preço − meses concedidos × mensalidade do
  -- plano) e não concede os meses — o assinante continua pagando a assinatura normalmente.
  if v_concede_plano_principal is not null then
    v_rank_produto := case v_concede_plano_principal when 'top2' then 1 when 'assessorado' then 2 when 'clube' then 3 else null end;
    v_rank_atual := case v_role
      when 'explorador' then 0 when 'top2' then 1 when 'top2_anual' then 1
      when 'assessorado' then 2 when 'assessorado_anual' then 2
      when 'clube' then 3 when 'clube_anual' then 3 else null end;
    if v_rank_produto is not null and v_rank_atual is not null and v_rank_atual > v_rank_produto then
      return jsonb_build_object('ok',false,'erro','plano_ja_superior');
    end if;
    if p_produto_tipo = 'curso' and v_rank_produto is not null and v_rank_atual = v_rank_produto
       and coalesce(v_concede_meses,0) > 0 then
      select preco into v_mensal from planos_config where plano_key = v_concede_plano_principal;
      if v_mensal is null or v_mensal <= 0 then
        return jsonb_build_object('ok',false,'erro','preco_plano_ilegivel');   -- sem mensalidade não há diferença a cobrar
      end if;
      v_preco := round(v_preco - v_concede_meses * v_mensal, 2);
      if v_preco <= 0 then return jsonb_build_object('ok',false,'erro','plano_ja_superior'); end if;
      v_sem_concessao := true;
    end if;
  end if;

  -- Investidor Pro em CURSO pago: paga (com o desconto do cadastro), não "já tem" (regra de 13/09).
  if p_produto_tipo = 'curso' and v_role in ('top2','top2_anual') and not v_sem_concessao
     and not (v_role = any(v_gratis) or 'top2_anual' = any(v_gratis))
     and not exists (select 1 from compras_produtos where user_id=p_user_id and produto_tipo=p_produto_tipo and produto_id=p_produto_id and status='ativo') then
    if v_desc_pro > 0 then v_preco := round(v_preco * (1 - least(v_desc_pro,100)/100.0), 2); end if;
    if v_preco <= 0 then return jsonb_build_object('ok',true,'ja_tem',true); end if;
  elsif v_role in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual','consultor','analista','advogado','admin')
     and not v_sem_concessao and not (p_produto_tipo = 'curso' and v_role in ('top2','top2_anual'))
     or v_role = any(v_gratis)
     or (v_role = 'top2' and 'top2_anual' = any(v_gratis))
     or exists (select 1 from compras_produtos where user_id=p_user_id and produto_tipo=p_produto_tipo and produto_id=p_produto_id and status='ativo')
  then
    return jsonb_build_object('ok',true,'ja_tem',true);
  end if;

  v_total := v_preco;

  if jsonb_typeof(coalesce(p_extras,'[]'::jsonb)) = 'array' then
    for v_item in select * from jsonb_array_elements(p_extras) loop
      v_et := nullif(v_item->>'tipo','');
      begin v_eid := (v_item->>'id')::uuid; exception when others then v_eid := null; end;
      continue when v_et is null or v_et not in ('curso','ebook') or v_eid is null or v_eid = p_produto_id;

      select b into v_oferta
        from jsonb_array_elements(v_ofertas) b
       where b->>'id' = v_eid::text and b->>'tipo' = v_et
       limit 1;
      continue when not found;
      v_desc := least(greatest(coalesce((v_oferta->>'desconto_pct')::numeric, 0), 0), 90);

      if v_et = 'ebook' then
        select coalesce(ativo,false), concede_plano, concede_meses
          into v_eativo, v_ep, v_em from ebooks_admin where id = v_eid;
      else
        select coalesce(ativo,false), concede_plano, concede_meses
          into v_eativo, v_ep, v_em from cursos_admin where id = v_eid;
      end if;
      if coalesce(v_oferta->>'concede_plano','') <> '' then
        v_ep := v_oferta->>'concede_plano';
        begin v_em := nullif(v_oferta->>'concede_meses','')::int; exception when others then v_em := null; end;
      end if;

      v_epreco := coalesce((produto_preco_vigente(v_et, v_eid)->>'preco')::numeric, 0);
      continue when v_epreco is null or not coalesce(v_eativo,false) or v_epreco <= 0;
      continue when exists (select 1 from compras_produtos
                             where user_id=p_user_id and produto_id=v_eid and status='ativo');
      continue when exists (select 1 from jsonb_array_elements(v_extras_ok) x where x->>'id' = v_eid::text);

      v_cobrado := round(v_epreco * (1 - v_desc/100.0), 2);
      v_total := v_total + v_cobrado;
      v_extras_ok := v_extras_ok || jsonb_build_object(
        'tipo', v_et, 'id', v_eid, 'valor_cobrado', v_cobrado,
        'desconto_pct', v_desc, 'valor_cheio', v_epreco,
        'concede_plano', nullif(v_ep,''),
        'concede_meses', v_em);
    end loop;
  end if;

  if coalesce(p_ref,'') <> '' then
    select codigo_indicacao into v_ref_cod from perfis
      where codigo_indicacao = upper(p_ref) and id <> p_user_id limit 1;
  end if;
  if v_ref_cod is null then
    select up.codigo_indicacao into v_ref_cod
      from perfis c
      join perfis up on up.id = c.indicado_por
     where c.id = p_user_id
       and up.id <> p_user_id
       and coalesce(up.ativo, true)
       and coalesce(up.codigo_indicacao,'') <> ''
     limit 1;
  end if;

  select id into v_compra_id from compras_produtos
    where user_id=p_user_id and produto_tipo=p_produto_tipo and produto_id=p_produto_id
      and status='pendente' and criado_em > now() - interval '2 hours'
      and coalesce(itens_extras,'[]'::jsonb) = v_extras_ok
      and valor = v_total and sem_concessao = v_sem_concessao
    order by criado_em desc limit 1;
  if v_compra_id is null then
    insert into compras_produtos (user_id, produto_tipo, produto_id, valor, status, ref_codigo, comissao_pct, itens_extras, sem_concessao)
      values (p_user_id, p_produto_tipo, p_produto_id, v_total, 'pendente', v_ref_cod, v_com, v_extras_ok, v_sem_concessao)
      returning id into v_compra_id;
  end if;

  return jsonb_build_object('ok',true,'ja_tem',false,'compra_id',v_compra_id,'valor',v_total,
                            'titulo',v_titulo,'comissao_pct',v_com,'extras',v_extras_ok,
                            'sem_concessao', v_sem_concessao,
                            'em_janela', coalesce((v_vig->>'em_janela')::boolean, false));
end; $function$;

CREATE OR REPLACE FUNCTION public.confirmar_compra_produto(p_compra_id uuid, p_gateway text, p_gateway_payment_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Regra de negócio aplicada aqui: produto.concede_plano, produto.order_bump, produto.bonus_e_upsell, comissao.rede_escopo
declare
  v_user uuid; v_valor numeric; v_status text; v_ref text; v_pct numeric; v_tipo text;
  v_ref_id uuid; v_com numeric; v_oid text; v_prod uuid; v_extras jsonb; v_item jsonb;
  v_concede text; v_meses int; v_bonus jsonb; v_bt text; v_bid uuid; v_bonus_dados int := 0;
  v_grants jsonb := '{}'::jsonb;
  v_k text; v_rank int; v_melhor_rank int := -1;
  v_plano_final text; v_meses_final int; v_ate timestamptz;
  v_rede jsonb;
  v_liquido numeric; v_sem_concessao boolean; v_base numeric;
  TETO_MESES constant int := 36;
begin
  select user_id, valor, status, ref_codigo, coalesce(comissao_pct,0), produto_tipo, produto_id,
         coalesce(itens_extras,'[]'::jsonb), valor_liquido, coalesce(sem_concessao,false)
    into v_user, v_valor, v_status, v_ref, v_pct, v_tipo, v_prod, v_extras, v_liquido, v_sem_concessao
    from compras_produtos where id = p_compra_id;
  if v_user is null then return jsonb_build_object('ok',false,'erro','compra_inexistente'); end if;
  if v_status = 'ativo' then return jsonb_build_object('ok',true,'ja_ativo',true,'produto_tipo',v_tipo,'produto_id',v_prod,'valor',v_valor); end if;
  if v_status <> 'pendente' then return jsonb_build_object('ok',false,'erro','status_'||v_status); end if;

  update compras_produtos
    set status='ativo', gateway=p_gateway, gateway_payment_id=p_gateway_payment_id, pago_em=now()
    where id = p_compra_id and status='pendente';

  -- Base da comissão (05/12): o LÍQUIDO que o gateway repassou, limitado ao preço (juro do cartão
  -- parcelado não comissiona). Sem líquido gravado pelo webhook, vale o preço, como sempre foi.
  v_base := case when coalesce(v_liquido,0) > 0 then least(v_liquido, v_valor) else v_valor end;

  if coalesce(v_ref,'') <> '' and v_pct > 0 and coalesce(p_gateway_payment_id,'') <> '' then
    select id into v_ref_id from perfis where codigo_indicacao = v_ref and id <> v_user limit 1;
    if v_ref_id is not null then
      v_com := round(v_base * v_pct / 100.0, 2);
      v_oid := p_gateway_payment_id || '-prod';
      if v_com > 0 and not exists (select 1 from saldo_lancamentos where origem_id = v_oid) then
        insert into comissoes (beneficiario_id, cliente_id, tipo, origem, referencia, valor_base, percentual, valor_comissao, competencia, status, gateway_payment_id, gateway)
          values (v_ref_id, v_user, 'afiliado', 'produto', 'Venda de '||v_tipo, v_base, v_pct, v_com, current_date, 'pendente', p_gateway_payment_id, p_gateway);
        insert into saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
          values (v_ref_id, 'comissao_venda', v_com, 'produto', v_oid, 'Comissao de venda de '||v_tipo, 'disponivel');
      end if;
      if v_tipo = 'curso' and v_base > 0 then
        v_rede := distribuir_comissao_rede_curso(v_ref_id, v_user, v_base, p_gateway_payment_id);
      end if;
    end if;
  end if;

  if v_tipo = 'curso' then
    select concede_plano, concede_meses, coalesce(bonus_produtos,'[]'::jsonb)
      into v_concede, v_meses, v_bonus from cursos_admin where id = v_prod;
  elsif v_tipo = 'ebook' then
    select concede_plano, concede_meses, coalesce(bonus_produtos,'[]'::jsonb)
      into v_concede, v_meses, v_bonus from ebooks_admin where id = v_prod;
  end if;
  v_bonus := coalesce(v_bonus, '[]'::jsonb);
  -- Assinante que pagou só a DIFERENÇA (05/12) não recebe os meses do plano: já os paga na assinatura.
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
                            'base_comissao', v_base, 'rede_curso', v_rede);
end; $function$;
