-- COPRODUÇÃO: estorno, virada de mês e fuso (bug bounty 11/12, pendência P0). Regra: comissao.coproducao
-- (30% acima do mínimo mensal de R$ 5.000 por coprodutor).
--
-- Três formas de pagar acima do devido, todas corrigidas aqui:
-- 1) ESTORNO não recalculava o mês: cada venda guarda o excedente calculado sobre o acumulado da hora; estornar uma venda
--    que tinha "consumido" o mínimo deixava as vendas seguintes do mês com excedente pago a mais. Agora o estorno chama
--    coproducao_reconciliar_mes(): devido do mês = max(0, soma das vendas válidas − mínimo); o que já foi creditado
--    (excedente das vendas válidas + ajustes anteriores do mês) é acertado por UM lançamento de ajuste (+ ou −).
-- 2) DÍVIDA DO SPLIT nunca era cobrada: split decidido na criação da cobrança e apurado no pagamento (boleto de 30/12 pago
--    em 02/01), ou ajuste negativo de estorno, viravam saldo negativo que o split seguinte ignorava — o coprodutor recebia
--    o split cheio com dívida aberta. Agora coproducao_split_previsto desconta a dívida do valor do split; a diferença
--    entra no saldo pela apuração (coproducao_creditar) e quita a dívida.
-- 3) FUSO: a competência era o mês em UTC; vendas das 21h às 24h do último dia caíam no mês seguinte. Agora é o mês de
--    São Paulo nas três funções.

create or replace function public.coproducao_competencia(p_quando timestamptz default now())
returns date
language sql
stable
as $$ select date_trunc('month', (p_quando at time zone 'America/Sao_Paulo'))::date $$;

create or replace function public.coproducao_saldo(p_benef uuid)
returns numeric
language sql
stable
set search_path = public
as $$
  -- Posição LÍQUIDA do coprodutor, incluindo crédito ainda "a liberar" (a trava saldo_lancamento_segura_ate_receber segura
  -- o positivo até o dinheiro entrar, mas o ajuste negativo nasce disponível). Negativo = dívida real a descontar do split.
  select coalesce(sum(valor), 0) from saldo_lancamentos where user_id = p_benef and status <> 'cancelado';
$$;

create or replace function public.coproducao_reconciliar_mes(p_benef uuid, p_competencia date)
returns jsonb
language plpgsql
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: comissao.coproducao
declare v_min numeric; v_bruto numeric; v_devido numeric; v_exc numeric; v_aj numeric; v_dif numeric; v_pref text;
begin
  -- current_user (não auth.role()): dentro de estornar_compra_produto (definer) roda como dono, mesmo chamado por admin.
  if current_user in ('anon', 'authenticated') then
    raise exception 'coproducao_reconciliar_mes: só pelo servidor' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('coproducao:' || p_benef::text));
  -- mínimo vigente na apuração do mês (todas as linhas do mês gravam o mesmo produto/mínimo do coprodutor)
  select max(minimo_mensal) into v_min from coproducao_apuracao where beneficiario_id = p_benef and competencia = p_competencia;
  if v_min is null then return jsonb_build_object('ok', true, 'sem_apuracao', true); end if;
  select coalesce(sum(valor_coprod), 0), coalesce(sum(excedente), 0) into v_bruto, v_exc
    from coproducao_apuracao where beneficiario_id = p_benef and competencia = p_competencia and estornado_em is null;
  v_devido := round(greatest(0, v_bruto - v_min), 2);
  v_pref := 'coprod-mes-' || p_benef::text || '-' || to_char(p_competencia, 'YYYY-MM') || '-';
  select coalesce(sum(valor), 0) into v_aj from saldo_lancamentos where origem_id like v_pref || '%' and status <> 'cancelado';
  v_dif := round(v_devido - (v_exc + v_aj), 2);
  if v_dif <> 0 then
    insert into saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
    values (p_benef, 'comissao_venda', v_dif, 'produto', v_pref || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS'),
            'Ajuste da coprodução de ' || to_char(p_competencia, 'MM/YYYY') || ' (estorno no mês: mínimo de R$ ' || v_min || ' recalculado)',
            'disponivel');
  end if;
  return jsonb_build_object('ok', true, 'devido', v_devido, 'creditado', v_exc + v_aj, 'ajuste', v_dif);
end $$;

create or replace function public.coproducao_split_previsto(p_compra_id uuid, p_base numeric)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: comissao.coproducao, comissao.split_asaas_direto
declare
  v_user uuid; v_prod uuid; v_benef uuid; v_pct numeric; v_min numeric; v_wallet text;
  v_val numeric; v_acum numeric; v_exc numeric; v_saldo numeric; v_split numeric;
begin
  select user_id, produto_id into v_user, v_prod from compras_produtos where id = p_compra_id;
  if v_prod is null or coalesce(p_base, 0) <= 0 then return jsonb_build_object('ok', false, 'motivo', 'parametros'); end if;
  select c.beneficiario_id, c.pct, coproducao_minimo(v_prod) into v_benef, v_pct, v_min from coprodutor_do_produto(v_prod) c;
  if v_benef is null then return jsonb_build_object('ok', false, 'motivo', 'sem_coproducao'); end if;
  if v_benef = v_user then return jsonb_build_object('ok', false, 'motivo', 'coprodutor_comprou'); end if;
  select wallet_id into v_wallet from parceiro_split where user_id = v_benef and ativo;
  if coalesce(v_wallet, '') = '' then return jsonb_build_object('ok', false, 'motivo', 'sem_carteira'); end if;
  if not coalesce((parceiro_split_apto(v_benef)->>'apto')::boolean, false) then
    return jsonb_build_object('ok', false, 'motivo', 'parceiro_fora_das_regras_do_saque');
  end if;

  v_val := round(p_base * v_pct / 100.0, 2);
  v_acum := coproducao_acumulado_mes(v_benef, coproducao_competencia());
  v_exc := coproducao_excedente(v_acum, v_val, v_min);
  if v_exc <= 0 then
    return jsonb_build_object('ok', false, 'motivo', 'abaixo_do_minimo', 'acumulado', v_acum, 'minimo', v_min);
  end if;
  -- Dívida aberta (saldo negativo) sai do split: a parte retida entra no saldo pela apuração e quita a dívida.
  v_saldo := coproducao_saldo(v_benef);
  v_split := round(greatest(0, v_exc + least(v_saldo, 0)), 2);
  if v_split <= 0 then
    return jsonb_build_object('ok', false, 'motivo', 'quitando_divida', 'divida', -v_saldo, 'excedente', v_exc);
  end if;
  return jsonb_build_object('ok', true, 'wallet_id', v_wallet, 'beneficiario_id', v_benef, 'valor', v_split,
                            'excedente', v_exc, 'divida_descontada', v_exc - v_split, 'acumulado', v_acum, 'minimo', v_min);
end $$;

create or replace function public.coproducao_creditar(p_compra_id uuid, p_base numeric, p_gateway text, p_gateway_payment_id text)
returns jsonb
language plpgsql
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: comissao.coproducao
  -- invoker de propósito: só roda com privilégio dentro de confirmar_compra_produto (definer); direto, a RLS barra.
declare
  v_user uuid; v_prod uuid; v_tipo text; v_benef uuid; v_pct numeric; v_min numeric;
  v_val numeric; v_acum numeric; v_exc numeric; v_split numeric; v_comp date; v_dif numeric;
  v_ref text; v_oid text;
begin
  select user_id, produto_id, produto_tipo, coalesce(split_coprod_valor, 0)
    into v_user, v_prod, v_tipo, v_split from compras_produtos where id = p_compra_id;
  if v_prod is null or coalesce(p_base,0) <= 0 or coalesce(p_gateway_payment_id,'') = '' then
    return jsonb_build_object('ok', false, 'motivo', 'parametros');
  end if;
  select c.beneficiario_id, c.pct, coproducao_minimo(v_prod) into v_benef, v_pct, v_min from coprodutor_do_produto(v_prod) c;
  if v_benef is null then return jsonb_build_object('ok', false, 'motivo', 'sem_coproducao'); end if;
  if v_benef = v_user then return jsonb_build_object('ok', false, 'motivo', 'coprodutor_comprou'); end if;
  if exists (select 1 from coproducao_apuracao where compra_id = p_compra_id) then
    return jsonb_build_object('ok', true, 'ja_apurado', true);
  end if;
  if p_gateway <> 'asaas' then v_split := 0; end if;

  perform pg_advisory_xact_lock(hashtext('coproducao:' || v_benef::text));

  v_comp := coproducao_competencia();   -- mês de São Paulo, não de UTC (11/12)
  v_val := round(p_base * v_pct / 100.0, 2);
  v_acum := coproducao_acumulado_mes(v_benef, v_comp);
  v_exc := coproducao_excedente(v_acum, v_val, v_min);

  insert into coproducao_apuracao (compra_id, beneficiario_id, competencia, base, pct, valor_coprod, minimo_mensal,
                                   acumulado_antes, excedente, via_split, gateway_payment_id)
  values (p_compra_id, v_benef, v_comp, p_base, v_pct, v_val, v_min, v_acum, v_exc, v_split, p_gateway_payment_id);

  if v_exc <= 0 and v_split <= 0 then
    return jsonb_build_object('ok', true, 'abaixo_do_minimo', true, 'acumulado', v_acum + v_val, 'minimo', v_min);
  end if;

  v_ref := 'Coprodução ('||v_pct||'%) — venda de '||v_tipo||case when v_min > 0 then ' (acima do mínimo de R$ '||v_min||' no mês)' else '' end;
  v_oid := p_gateway_payment_id || '-coprod';

  if v_exc > 0 then
    insert into comissoes (beneficiario_id, cliente_id, tipo, origem, referencia, valor_base, percentual, valor_comissao, competencia, status, gateway_payment_id, gateway)
      values (v_benef, v_user, 'afiliado', 'produto', v_ref, p_base, v_pct, v_exc, current_date,
              case when v_split >= v_exc then 'pago' else 'pendente' end, p_gateway_payment_id, p_gateway);
  end if;

  if v_split > 0 then
    insert into saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
      values (v_benef, 'comissao_venda', v_split, 'produto', v_oid, v_ref||' — repassada na hora pelo Asaas', 'repassado_split'),
             (v_benef, 'saque', -v_split, 'produto', 'split-coprod-'||p_gateway_payment_id, 'Repasse automatico na conta Asaas (split da coprodução)', 'repassado_split');
  end if;

  -- Diferença entre o devido e o que foi por split vai para o saldo: positiva quita dívida/vira saque; negativa vira dívida,
  -- descontada do próximo split (coproducao_split_previsto).
  v_dif := round(v_exc - v_split, 2);
  if v_dif > 0 then
    insert into saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
      values (v_benef, 'comissao_venda', v_dif, 'produto', v_oid || '-saldo', v_ref, 'disponivel');
  elsif v_dif < 0 then
    insert into saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
      values (v_benef, 'comissao_venda', v_dif, 'produto', v_oid || '-ajuste', 'Ajuste: split da coprodução acima do devido no mês (descontado do próximo repasse)', 'disponivel');
  end if;

  return jsonb_build_object('ok', true, 'beneficiario', v_benef, 'pct', v_pct, 'valor_coprod', v_val,
                            'acumulado_antes', v_acum, 'excedente', v_exc, 'via_split', v_split);
end $$;

-- Teste (11/12, transação desfeita): 3 vendas → R$ 600 devido; estorno da que consumiu o mínimo → 0; nova venda → 300;
-- dívida de R$ 100 → split de 4.900 em vez de 5.000 e saldo zerado; venda 31/12 22h30 (Brasília) → competência dezembro.

-- Estorno passa a reconciliar o mês do coprodutor (item 1). Corpo igual ao anterior, mais o laço de reconciliação.
create or replace function public.estornar_compra_produto(p_gateway_payment_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: comissao.coproducao
declare
  v_n int := 0; v_bonus int := 0; v_lanc int := 0;
  v_like text; v_c record; v_perfil record; v_resta timestamptz; v_cortesia text := null;
  v_a record; v_meses jsonb := '[]'::jsonb;
begin
  if coalesce(p_gateway_payment_id,'') = '' then return jsonb_build_object('ok',false,'erro','sem_id'); end if;
  v_like := replace(replace(replace(p_gateway_payment_id, '\', '\\'), '%', '\%'), '_', '\_');

  for v_c in
    update public.compras_produtos set status='estornado'
     where gateway_payment_id = p_gateway_payment_id and status='ativo'
    returning id, user_id, plano_concedido
  loop
    v_n := v_n + 1;
    with b as (
      update public.compras_produtos set status='estornado'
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
    update public.saldo_lancamentos set status='cancelado'
     where (origem_id = p_gateway_payment_id || '-prod' or origem_id like v_like || '-prod-%'
            or origem_id = p_gateway_payment_id || '-coprod' or origem_id like v_like || '-coprod-%')
       and status <> 'cancelado' returning 1
  ) select count(*) into v_lanc from l;
  update public.comissoes set status='cancelado'
    where gateway_payment_id = p_gateway_payment_id and origem='produto' and status <> 'cancelado';

  -- Mês do coprodutor recalculado sem a venda estornada (o mínimo pode ter sido "consumido" por ela).
  for v_a in select distinct (e->>'b')::uuid b, (e->>'c')::date c from jsonb_array_elements(v_meses) e loop
    perform public.coproducao_reconciliar_mes(v_a.b, v_a.c);
  end loop;

  return jsonb_build_object('ok',true,'compras_estornadas',v_n,'bonus_estornados',v_bonus,
                            'lancamentos_cancelados',v_lanc,'cortesia',v_cortesia,'meses_coproducao',jsonb_array_length(v_meses));
end; $$;
