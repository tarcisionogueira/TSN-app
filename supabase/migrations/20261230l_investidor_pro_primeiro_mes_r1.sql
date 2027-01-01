-- 30/12 (dono): Investidor Pro por R$ 1 no primeiro mês e R$ 89,90 a partir do segundo, no cartão, só para quem nunca assinou (uma vez por CPF),
-- com até 3 análises de cada tipo nesse mês. Nasce DESLIGADA: abrir é select public.oferta_entrada_abrir(7).
alter table public.links_promo add column if not exists promo_meses integer;          -- null = 12 (regra de 22/10)
alter table public.links_promo add column if not exists so_primeira_vez boolean not null default false;
alter table public.links_promo add column if not exists limite_relatorios integer;

create table if not exists public.promo_plano_uso (
  user_id uuid primary key references auth.users(id) on delete cascade,
  codigo text not null,
  cpf_hash text not null unique,
  preco numeric not null,
  meses integer not null,
  limite_relatorios integer,
  inicio timestamptz not null default now()
);
alter table public.promo_plano_uso enable row level security;  -- sem política: só o servidor

create or replace function public.promo_plano_preco(p_codigo text, p_user_id uuid, p_plano text)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v public.links_promo%rowtype; v_role text; v_cpf text; v_pago timestamptz; v_ant text;
begin
  if coalesce(auth.role(), '') <> 'service_role' and current_user not in ('postgres', 'supabase_admin') then
    raise exception 'promo_plano_preco: só o servidor';
  end if;
  select * into v from public.links_promo where codigo = upper(trim(coalesce(p_codigo, ''))) limit 1;
  if not found or not v.ativo then return jsonb_build_object('ok', false, 'motivo', 'link_inativo'); end if;
  if coalesce(v.recorrente_preco, 0) <= 0 or v.produto is distinct from p_plano then
    return jsonb_build_object('ok', false, 'motivo', 'link_nao_e_deste_plano');
  end if;
  if (v.validade_ate is not null and v.validade_ate < now())
     or (v.desconto_validade_ate is not null and v.desconto_validade_ate < now()) then
    return jsonb_build_object('ok', false, 'motivo', 'link_vencido');
  end if;
  if v.uso_unico and v.reservado_para is not null and v.reservado_para <> p_user_id then
    return jsonb_build_object('ok', false, 'motivo', 'link_ja_usado');
  end if;
  select role, cpf_hash, plano_pago_em, role_anterior into v_role, v_cpf, v_pago, v_ant from public.perfis where id = p_user_id;
  if v_role is distinct from 'explorador' then
    return jsonb_build_object('ok', false, 'motivo', 'so_para_explorador');
  end if;
  -- valor_contratado nunca foi preenchido pelo webhook: o valor do mandato está em dados_mp (30/12).
  if exists (select 1 from public.mp_assinaturas a
              where a.user_id = p_user_id and a.plano_key like v.produto || '%' and a.status in ('cancelled', 'paused')
                and not v.so_primeira_vez
                and abs(coalesce(a.valor_contratado, (a.dados_mp->'auto_recurring'->>'transaction_amount')::numeric, 0) - v.recorrente_preco) < 0.05) then
    return jsonb_build_object('ok', false, 'motivo', 'beneficio_perdido');
  end if;
  if v.so_primeira_vez then
    if v_pago is not null or v_ant is not null
       or exists (select 1 from public.mp_pagamentos m where m.user_id = p_user_id and m.status = 'approved' and m.plano_key ~ '^(top2|clube|assessorado|combo)') then
      return jsonb_build_object('ok', false, 'motivo', 'ja_assinou');
    end if;
    if coalesce(v_cpf, '') = '' then return jsonb_build_object('ok', false, 'motivo', 'falta_cpf'); end if;
    if exists (select 1 from public.promo_plano_uso u where u.cpf_hash = v_cpf and u.user_id <> p_user_id)
       or exists (select 1 from public.perfis p where p.cpf_hash = v_cpf and p.id <> p_user_id and (p.plano_pago_em is not null or p.role <> 'explorador')) then
      return jsonb_build_object('ok', false, 'motivo', 'cpf_ja_usou');
    end if;
    insert into public.promo_plano_uso (user_id, codigo, cpf_hash, preco, meses, limite_relatorios)
    values (p_user_id, v.codigo, v_cpf, v.recorrente_preco, coalesce(v.promo_meses, 12), v.limite_relatorios)
    on conflict (user_id) do update set codigo = excluded.codigo, cpf_hash = excluded.cpf_hash, preco = excluded.preco,
      meses = excluded.meses, limite_relatorios = excluded.limite_relatorios, inicio = now();
  end if;
  if v.uso_unico and v.reservado_para is null then
    update public.links_promo set reservado_para = p_user_id where id = v.id and reservado_para is null;
  end if;
  return jsonb_build_object('ok', true, 'preco', v.recorrente_preco, 'codigo', v.codigo);
end $function$;

-- Limite do período promocional. Conta desde a adesão: a virada do mês não devolve outras 3 análises.
create or replace function public.limite_ia_efetivo(p_user_id uuid, p_tipo text)
 returns integer language sql stable security definer set search_path to 'public' as $function$
  select case
    when p.role = 'admin' then null::int
    when p.role = 'top2' and u.user_id is not null and p_tipo in ('mercado', 'documental', 'veiculo') then
      greatest(0, u.limite_relatorios - case when u.inicio >= date_trunc('month', now()) then 0
        when p_tipo = 'veiculo' then public.analises_veiculo_usadas_mes(p.id, u.inicio) - public.analises_veiculo_usadas_mes(p.id, date_trunc('month', now()))
        else public.analises_usadas_mes(p.id, p_tipo, u.inicio) - public.analises_usadas_mes(p.id, p_tipo, date_trunc('month', now())) end)
    when p_tipo = 'veiculo' and p.role in ('analista','advogado','consultor') then public.limite_ia(p.role, p_tipo)
    -- Assessoria (23/10, regra_negocio['assessoria.inclui_combo']) e plano único (22/12, regra_negocio['investidor_pro.inclui_veiculos']): 10 por mês.
    when p_tipo = 'veiculo' and p.role in ('assessorado','assessorado_anual','top2','top2_anual','clube','clube_anual') then 10
    when p_tipo = 'veiculo' then case when p.acesso_veiculos_ate > now() - interval '3 days' then 10 else 0 end
    when p.plano_legado
         and p.role in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual')
      then case p_tipo when 'indice' then 5 else 15 end
    else public.limite_ia(p.role, p_tipo)
  end
  from public.perfis p
  left join public.promo_plano_uso u on u.user_id = p.id and u.limite_relatorios is not null
       and now() < u.inicio + make_interval(months => u.meses) and coalesce(p.plano_ciclo, 'mensal') = 'mensal'
  where p.id = p_user_id
$function$;

insert into public.links_promo (codigo, produto, produto_tipo, recorrente_preco, promo_meses, so_primeira_vez, limite_relatorios, ativo, criado_por, descricao_condicoes)
select 'PRO1-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6)), 'top2', 'plano', 1, 1, true, 3, false, criado_por,
       'Primeiro mês por R$ 1, com até 3 análises de cada tipo. Depois, o valor normal do plano por mês, no mesmo cartão. Cancele quando quiser, sem multa. Só para quem nunca assinou, uma vez por CPF.'
  from public.links_promo where codigo = '4E4318ED'
   and not exists (select 1 from public.links_promo where so_primeira_vez);

create or replace function public.oferta_entrada_abrir(p_dias integer default 7) returns text
language sql security invoker set search_path to 'public' as $f$
  -- Regra de negócio aplicada aqui: plano.oferta_entrada
  update links_promo set ativo = true, validade_ate = (((now() at time zone 'America/Sao_Paulo')::date + p_dias + 1)::timestamp at time zone 'America/Sao_Paulo')
   where so_primeira_vez and p_dias between 1 and 60 returning codigo;
$f$;
