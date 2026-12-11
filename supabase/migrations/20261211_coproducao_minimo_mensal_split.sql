-- COPRODUÇÃO COM MÍNIMO GARANTIDO + SPLIT NO ASAAS (11/12, dono).
--
-- Acordo do dono com o coprodutor do PPA7D: ele recebe um FIXO de R$ 5.000 por mês (pago por fora,
-- com a nota dele). Os 30% de coprodução só são repassados no que PASSAR de R$ 5.000 no mês; abaixo
-- disso o valor fica com a empresa (o fixo já o remunera). Até 11/12 o sistema creditava os 30% desde
-- a primeira venda, o que somado ao fixo pagaria EM DOBRO.
--
-- Como funciona:
--   · `coproducao_apuracao` guarda, por venda confirmada, os 30% apurados e quanto disso passou do
--     mínimo do mês (`excedente`). O acumulado do mês é a soma das vendas não estornadas.
--   · Na criação da cobrança do Asaas, `coproducao_split_previsto` estima o excedente desta venda;
--     se houver e o coprodutor tiver carteira, ele entra no split e cai direto na conta dele.
--   · Na confirmação, `coproducao_creditar` apura o valor REAL (o mês pode ter andado entre a
--     criação e o pagamento): o que foi por split vira par crédito/saque 'repassado_split'; a
--     diferença a favor dele vai ao saldo; o que foi a mais por split vira desconto no saldo.
--   · Estorno: a venda sai do acumulado e o crédito '-coprod' é cancelado (até 11/12 o estorno não
--     cancelava a coprodução: só '-prod' e '-prod-%').

-- 1) Regra: o mínimo mensal mora no cadastro do produto da coprodução.
update public.regra_negocio
   set valor = jsonb_set(valor, '{produtos}', (
         select jsonb_agg(case when e->>'produto_id' = '76a935f1-6a1c-4d87-bc20-33b1699db330'
                               then e || jsonb_build_object('minimo_mensal', 5000, 'pagamento', 'split_asaas_acima_do_minimo')
                               else e end)
           from jsonb_array_elements(valor->'produtos') e)),
       descricao = 'Coprodutor recebe pct de toda venda do produto, sobre o líquido da tarifa padrão. Com minimo_mensal: ele tem um fixo pago por fora e só recebe o que os pct do mês passarem do mínimo (abaixo fica com a empresa); o excedente vai por split no Asaas quando há carteira, senão ao saldo. Se ele mesmo indicou, recebe só a coprodução; se outro parceiro indicou, os dois recebem.',
       aplicada_por = array['coproducao_creditar','coproducao_split_previsto','coproducao_minimo','confirmar_compra_produto','split_para_compra','estornar_compra_produto'],
       atualizado_em = now()
 where chave = 'comissao.coproducao';

-- 2) Apuração por venda.
create table if not exists public.coproducao_apuracao (
  compra_id uuid primary key references public.compras_produtos(id),
  beneficiario_id uuid not null references public.perfis(id),
  competencia date not null,              -- 1º dia do mês da confirmação
  base numeric not null,
  pct numeric not null,
  valor_coprod numeric not null,          -- pct sobre a base (o que contaria sem mínimo)
  minimo_mensal numeric not null default 0,
  acumulado_antes numeric not null,       -- soma do mês antes desta venda
  excedente numeric not null,             -- parte desta venda acima do mínimo do mês
  via_split numeric not null default 0,   -- quanto saiu na cobrança do Asaas
  gateway_payment_id text,
  estornado_em timestamptz,
  criado_em timestamptz not null default now()
);
alter table public.coproducao_apuracao enable row level security;
create index if not exists coproducao_apuracao_mes on public.coproducao_apuracao (beneficiario_id, competencia) where estornado_em is null;

-- Quanto a cobrança desta compra levou de coprodução por split (gravado ao criar a cobrança).
alter table public.compras_produtos add column if not exists split_coprod_valor numeric;

-- 3) Mínimo mensal do coprodutor (função à parte: coprodutor_do_produto fica como está, para não
-- precisar recriá-la com outro tipo de retorno).
create or replace function public.coproducao_minimo(p_produto uuid)
returns numeric
language sql stable set search_path to 'public'
as $$
  -- Regra de negócio aplicada aqui: comissao.coproducao
  select coalesce((select (e->>'minimo_mensal')::numeric
    from regra_negocio r, jsonb_array_elements(coalesce(r.valor->'produtos','[]'::jsonb)) e
   where r.chave = 'comissao.coproducao' and r.ativo
     and (e->>'produto_id')::uuid = p_produto
   limit 1), 0);
$$;

-- Acumulado de coprodução do mês (vendas confirmadas e não estornadas).
create or replace function public.coproducao_acumulado_mes(p_benef uuid, p_competencia date)
returns numeric language sql stable set search_path to 'public'
as $$
  select coalesce(sum(valor_coprod), 0) from coproducao_apuracao
   where beneficiario_id = p_benef and competencia = p_competencia and estornado_em is null;
$$;

-- Parte de um valor que passa do mínimo, dado o acumulado antes dele.
create or replace function public.coproducao_excedente(p_acum numeric, p_valor numeric, p_minimo numeric)
returns numeric language sql immutable
as $$
  select round(greatest(0, p_acum + p_valor - p_minimo) - greatest(0, p_acum - p_minimo), 2);
$$;

-- 4) Previsão na criação da cobrança: quanto da coprodução desta venda vai por split.
-- SECURITY INVOKER: só o servidor (service key) enxerga parceiro_split.
create or replace function public.coproducao_split_previsto(p_compra_id uuid, p_base numeric)
returns jsonb
language plpgsql stable set search_path to 'public'
as $$
  -- Regra de negócio aplicada aqui: comissao.coproducao
declare
  v_user uuid; v_prod uuid; v_benef uuid; v_pct numeric; v_min numeric; v_wallet text;
  v_val numeric; v_acum numeric; v_exc numeric;
begin
  select user_id, produto_id into v_user, v_prod from compras_produtos where id = p_compra_id;
  if v_prod is null or coalesce(p_base, 0) <= 0 then return jsonb_build_object('ok', false, 'motivo', 'parametros'); end if;
  select c.beneficiario_id, c.pct, coproducao_minimo(v_prod) into v_benef, v_pct, v_min from coprodutor_do_produto(v_prod) c;
  if v_benef is null then return jsonb_build_object('ok', false, 'motivo', 'sem_coproducao'); end if;
  if v_benef = v_user then return jsonb_build_object('ok', false, 'motivo', 'coprodutor_comprou'); end if;
  select wallet_id into v_wallet from parceiro_split where user_id = v_benef and ativo;
  if coalesce(v_wallet, '') = '' then return jsonb_build_object('ok', false, 'motivo', 'sem_carteira'); end if;

  v_val := round(p_base * v_pct / 100.0, 2);
  v_acum := coproducao_acumulado_mes(v_benef, date_trunc('month', now())::date);
  v_exc := coproducao_excedente(v_acum, v_val, v_min);
  if v_exc <= 0 then
    return jsonb_build_object('ok', false, 'motivo', 'abaixo_do_minimo', 'acumulado', v_acum, 'minimo', v_min);
  end if;
  return jsonb_build_object('ok', true, 'wallet_id', v_wallet, 'beneficiario_id', v_benef, 'valor', v_exc,
                            'acumulado', v_acum, 'minimo', v_min);
end $$;

-- 5) Apuração e crédito na confirmação (chamada dentro de confirmar_compra_produto, que é definer).
create or replace function public.coproducao_creditar(p_compra_id uuid, p_base numeric, p_gateway text, p_gateway_payment_id text)
returns jsonb
language plpgsql set search_path to 'public'
as $function$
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
  if p_gateway <> 'asaas' then v_split := 0; end if;   -- só o Asaas leva split

  -- Duas confirmações do mesmo coprodutor ao mesmo tempo não podem ler o mesmo acumulado.
  perform pg_advisory_xact_lock(hashtext('coproducao:' || v_benef::text));

  v_comp := date_trunc('month', now())::date;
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
    -- O Asaas já repassou v_split: crédito + saque em par, saldo líquido zero (mesmo desenho do split de indicação).
    insert into saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
      values (v_benef, 'comissao_venda', v_split, 'produto', v_oid, v_ref||' — repassada na hora pelo Asaas', 'repassado_split'),
             (v_benef, 'saque', -v_split, 'produto', 'split-coprod-'||p_gateway_payment_id, 'Repasse automatico na conta Asaas (split da coprodução)', 'repassado_split');
  end if;

  v_dif := round(v_exc - v_split, 2);
  if v_dif > 0 then
    -- O mês passou do mínimo depois de a cobrança ser criada (ou não houve split): a diferença vai ao saldo.
    insert into saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
      values (v_benef, 'comissao_venda', v_dif, 'produto', v_oid || '-saldo', v_ref, 'disponivel');
  elsif v_dif < 0 then
    -- Foi a mais por split (outra venda do mês foi estornada entre a criação e o pagamento):
    -- desconta das próximas comissões, como qualquer estorno pós-repasse.
    insert into saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
      values (v_benef, 'comissao_venda', v_dif, 'produto', v_oid || '-ajuste', 'Ajuste: split da coprodução acima do devido no mês', 'disponivel');
  end if;

  return jsonb_build_object('ok', true, 'beneficiario', v_benef, 'pct', v_pct, 'valor_coprod', v_val,
                            'acumulado_antes', v_acum, 'excedente', v_exc, 'via_split', v_split);
end $function$;

-- 6) Split de indicação: sem mudança de lógica (o coprodutor que indicou não leva split de
-- indicação). Recriada igual, para a migração deixar registrado o corpo vigente.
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

-- 7) Estorno: a venda sai do acumulado do mês e o crédito da coprodução é cancelado.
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

    -- Coprodução: a venda estornada deixa de contar para o mínimo do mês.
    update public.coproducao_apuracao set estornado_em = now()
     where compra_id = v_c.id and estornado_em is null;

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

  -- Cancela os créditos ('-prod', '-prod-nN', '-coprod', '-coprod-saldo', '-coprod-ajuste'); o saque
  -- de split ('split-…') fica, e o saldo negativo é descontado das próximas comissões.
  with l as (
    update public.saldo_lancamentos set status='cancelado'
     where (origem_id = p_gateway_payment_id || '-prod' or origem_id like v_like || '-prod-%'
            or origem_id = p_gateway_payment_id || '-coprod' or origem_id like v_like || '-coprod-%')
       and status <> 'cancelado' returning 1
  ) select count(*) into v_lanc from l;
  update public.comissoes set status='cancelado'
    where gateway_payment_id = p_gateway_payment_id and origem='produto' and status <> 'cancelado';

  return jsonb_build_object('ok',true,'compras_estornadas',v_n,'bonus_estornados',v_bonus,
                            'lancamentos_cancelados',v_lanc,'cortesia',v_cortesia);
end; $function$;

-- Sem revoke aqui: as duas funções de dinheiro são SECURITY INVOKER e só têm efeito com a service key
-- (parceiro_split e coproducao_apuracao têm RLS sem política; pelo navegador respondem 'sem_carteira' / barram).
