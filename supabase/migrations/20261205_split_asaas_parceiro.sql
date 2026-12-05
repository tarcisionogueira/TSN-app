-- SPLIT ASAAS PARA O PARCEIRO (05/12, dono). Parceiro com conta Asaas recebe a comissão da
-- indicação DIRETA na hora em que o pagamento compensa (split da própria cobrança); quem não tem
-- conta segue no saque mensal do dia 10. Regras do dono:
--   · só a indicação DIRETA vai por split; a rede (níveis acima) continua no saldo/saque;
--   · o teto mensal (saque.teto_sem_nf: acima de R$ 2.500 no mês exige plano pago) CONTINUA valendo —
--     o split conta como valor recebido no mês; sem plano pago e acima do teto, cai no saque normal;
--   · no split não se exige nota do parceiro: ele recebe a parte dele direto e o Termo de Parceria
--     ampara o nosso faturamento só da nossa parte (sem dupla tributação).
-- Só vale em cobrança feita pelo Asaas (o Mercado Pago não tem split com carteira Asaas).
--
-- Livro-caixa: a comissão entra como `comissao_venda` com status 'repassado_split' e, em par, um
-- `saque` negativo com o mesmo status (origem 'split-<pagamento>'): saldo disponível líquido ZERO,
-- e `saque_sacado_na_janela` enxerga o valor (tipo saque) para o teto do mês. Estorno da compra
-- cancela só o crédito (origem '<pagamento>-prod') → o saque fica, o saldo vai a negativo e o
-- valor é descontado das próximas comissões (mesma recuperação de qualquer estorno pós-saque).

-- Carteira Asaas validada pela EQUIPE (o parceiro não edita: redirecionaria repasse). Sem política
-- de RLS: só o servidor (service key) lê e grava.
create table if not exists public.parceiro_split (
  user_id uuid primary key references public.perfis(id),
  wallet_id text not null,
  ativo boolean not null default true,
  observacao text,
  criado_em timestamptz not null default now()
);
alter table public.parceiro_split enable row level security;

alter table public.compras_produtos
  add column if not exists split_wallet_id text,
  add column if not exists split_pct numeric;

-- Decide, na hora de criar a cobrança, se a comissão direta desta compra vai por split.
-- SECURITY INVOKER: chamada pelo servidor (service key, ignora RLS); pelo navegador não enxerga
-- parceiro_split (RLS sem política) e responde "sem_carteira".
create or replace function public.split_para_compra(p_compra_id uuid)
returns jsonb
language plpgsql
stable
set search_path to 'public'
as $function$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto
declare
  v_c record; v_ref uuid; v_role text; v_wallet text; v_regra jsonb; v_teto numeric; v_est numeric;
begin
  select valor into v_regra from regra_negocio where chave = 'comissao.split_asaas_direto' and ativo;
  if v_regra is null or not coalesce((v_regra->>'ativo')::boolean, true) then return jsonb_build_object('ok', false, 'motivo', 'regra_desligada'); end if;

  select user_id, valor, ref_codigo, coalesce(comissao_pct, 0) pct into v_c from compras_produtos where id = p_compra_id;
  if v_c.user_id is null then return jsonb_build_object('ok', false, 'motivo', 'compra_inexistente'); end if;
  if coalesce(v_c.ref_codigo, '') = '' or v_c.pct <= 0 then return jsonb_build_object('ok', false, 'motivo', 'sem_indicante'); end if;

  select id, role into v_ref, v_role from perfis where codigo_indicacao = v_c.ref_codigo and id <> v_c.user_id limit 1;
  if v_ref is null then return jsonb_build_object('ok', false, 'motivo', 'sem_indicante'); end if;
  select wallet_id into v_wallet from parceiro_split where user_id = v_ref and ativo;
  if coalesce(v_wallet, '') = '' then return jsonb_build_object('ok', false, 'motivo', 'sem_carteira'); end if;

  -- Teto do mês (saque.teto_sem_nf): sem plano pago, o que passaria do teto vai para o saque normal.
  v_teto := coalesce((regra('saque.teto_sem_nf')->>'valor')::numeric, 2500);
  v_est := round(v_c.valor * v_c.pct / 100.0, 2);
  if v_role not in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual')
     and saque_sacado_na_janela(v_ref) + v_est > v_teto then
    return jsonb_build_object('ok', false, 'motivo', 'teto_mes_sem_plano_pago');
  end if;

  return jsonb_build_object('ok', true, 'wallet_id', v_wallet, 'pct', v_c.pct, 'parceiro_id', v_ref,
                            'valor_estimado', v_est);
end $function$;

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('comissao.split_asaas_direto',
  jsonb_build_object('ativo', true, 'escopo', 'indicacao_direta', 'gateway', 'asaas', 'exige_nf', false, 'respeita_teto_mes', true),
  'Parceiro com carteira Asaas validada (parceiro_split) recebe a comissão da indicação DIRETA por split na própria cobrança do Asaas; rede segue no saldo. Teto mensal sem plano pago continua valendo (o split conta como recebido no mês). Sem NF do parceiro no split (dono, 05/12).',
  array['split_para_compra', 'confirmar_compra_produto'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

CREATE OR REPLACE FUNCTION public.confirmar_compra_produto(p_compra_id uuid, p_gateway text, p_gateway_payment_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Regra de negócio aplicada aqui: produto.concede_plano, produto.order_bump, produto.bonus_e_upsell, comissao.rede_escopo, comissao.split_asaas_direto
declare
  v_user uuid; v_valor numeric; v_status text; v_ref text; v_pct numeric; v_tipo text;
  v_ref_id uuid; v_com numeric; v_oid text; v_prod uuid; v_extras jsonb; v_item jsonb;
  v_concede text; v_meses int; v_bonus jsonb; v_bt text; v_bid uuid; v_bonus_dados int := 0;
  v_grants jsonb := '{}'::jsonb;
  v_k text; v_rank int; v_melhor_rank int := -1;
  v_plano_final text; v_meses_final int; v_ate timestamptz;
  v_rede jsonb;
  v_liquido numeric; v_sem_concessao boolean; v_base numeric; v_split text;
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

  -- Base da comissão (05/12): o LÍQUIDO que o gateway repassou, limitado ao preço (juro do cartão
  -- parcelado não comissiona). Sem líquido gravado pelo webhook, vale o preço, como sempre foi.
  v_base := case when coalesce(v_liquido,0) > 0 then least(v_liquido, v_valor) else v_valor end;

  if coalesce(v_ref,'') <> '' and v_pct > 0 and coalesce(p_gateway_payment_id,'') <> '' then
    select id into v_ref_id from perfis where codigo_indicacao = v_ref and id <> v_user limit 1;
    if v_ref_id is not null then
      v_com := round(v_base * v_pct / 100.0, 2);
      v_oid := p_gateway_payment_id || '-prod';
      if v_com > 0 and not exists (select 1 from saldo_lancamentos where origem_id = v_oid) then
        if v_split is not null and p_gateway = 'asaas' then
          -- SPLIT (comissao.split_asaas_direto, 05/12): o Asaas já repassou a parte do parceiro na
          -- própria cobrança. Crédito + saque em par com status 'repassado_split' → saldo líquido zero;
          -- o saque conta no teto do mês. Estorno cancela só o crédito ('<pag>-prod') → saldo negativo.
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
                            'base_comissao', v_base, 'split', v_split is not null, 'rede_curso', v_rede);
end; $function$;
