-- 01/01/2027 (dono): o primeiro mês por R$ 1 vai para as redes como "promoção de aniversário", em LOTES de 50 vagas que valem de verdade:
-- cheio o lote, o checkout recusa e o próximo só abre com o ok do dono. Nada é ligado aqui.
-- Abrir um lote: select public.oferta_entrada_abrir_lote('2027-01-31');   Ver: select public.oferta_entrada_lote();
-- oferta_entrada_abrir(dias) continua abrindo só por data, sem lote (o modelo do WhatsApp promete só a data).
alter table public.links_promo add column if not exists lote_vagas integer;          -- null = sem limite de vagas
alter table public.links_promo add column if not exists lote_numero integer not null default 0;
alter table public.links_promo add column if not exists lote_inicio timestamptz;
alter table public.links_promo add column if not exists lote_esgotado_em timestamptz;
alter table public.links_promo add column if not exists lote_aviso text;             -- último aviso ao dono: 'perto' | 'acabou'

-- Situação do lote. Vendida = mandato autorizado ou pagamento aprovado; em andamento = abriu o pagamento há menos de 30 min.
create or replace function public.oferta_entrada_lote(p_exceto uuid default null, p_avisado text default null) returns jsonb
language plpgsql security invoker set search_path to 'public' as $function$
declare v links_promo%rowtype; v_vendidas int; v_andamento int; v_aviso text;
begin
  if coalesce(auth.role(), '') <> 'service_role' and current_user not in ('postgres', 'supabase_admin') then
    raise exception 'oferta_entrada_lote: só o servidor';
  end if;
  select * into v from links_promo where so_primeira_vez limit 1;
  if not found or not v.ativo or v.lote_vagas is null then return jsonb_build_object('aberto', false, 'esgotado', false, 'vendidas', 0, 'em_andamento', 0); end if;
  select count(*) filter (where pago), count(*) filter (where not pago and inicio > now() - interval '30 minutes' and user_id is distinct from p_exceto)
    into v_vendidas, v_andamento
    from (select u.user_id, u.inicio,
                 exists (select 1 from mp_assinaturas a where a.user_id = u.user_id and a.plano_key = 'top2' and a.status = 'authorized' and a.criado_em >= u.inicio - interval '1 day')
                 or exists (select 1 from mp_pagamentos m where m.user_id = u.user_id and m.plano_key = 'top2' and m.status = 'approved' and m.criado_em >= u.inicio - interval '1 day') pago
            from promo_plano_uso u where u.codigo = v.codigo and u.inicio >= v.lote_inicio) x;
  if v_vendidas >= v.lote_vagas and v.lote_esgotado_em is null then
    update links_promo set lote_esgotado_em = now() where id = v.id returning lote_esgotado_em into v.lote_esgotado_em;
  end if;
  if p_avisado in ('perto', 'acabou') then
    update links_promo set lote_aviso = p_avisado where id = v.id; v.lote_aviso := p_avisado;
  end if;
  v_aviso := case when v.lote_esgotado_em is not null and v.lote_aviso is distinct from 'acabou' then 'acabou'
                  when v.lote_esgotado_em is null and v.lote_aviso is null and v_vendidas >= ceil(v.lote_vagas * 0.9) then 'perto' end;
  return jsonb_build_object('aberto', v.validade_ate > now() and v.lote_esgotado_em is null, 'lote', v.lote_numero, 'vagas', v.lote_vagas, 'vendidas', v_vendidas,
    'em_andamento', v_andamento, 'esgotado', v.lote_esgotado_em is not null, 'validade_ate', v.validade_ate, 'avisar', v_aviso);
end $function$;

-- Abre o próximo lote (só com ok do dono). Recusa se o atual ainda estiver vendendo: zerar a conta no meio passaria do que foi anunciado.
create or replace function public.oferta_entrada_abrir_lote(p_ate date, p_vagas integer default 50) returns jsonb
language plpgsql security invoker set search_path to 'public' as $function$
declare v links_promo%rowtype; v_fim timestamptz := (p_ate + 1)::timestamp at time zone 'America/Sao_Paulo';
begin
  -- Regra de negócio aplicada aqui: plano.oferta_entrada
  if p_vagas not between 1 and 500 or v_fim <= now() or v_fim > now() + interval '60 days' then raise exception 'data (até 60 dias) ou número de vagas inválido'; end if;
  select * into v from links_promo where so_primeira_vez for update;
  if not found then raise exception 'a oferta do primeiro mês não existe'; end if;
  if v.ativo and v.validade_ate > now() and v.lote_esgotado_em is null then raise exception 'a oferta já está aberta até %', v.validade_ate; end if;
  update links_promo set ativo = true, validade_ate = v_fim, lote_vagas = p_vagas, lote_numero = v.lote_numero + 1, lote_inicio = now(), lote_esgotado_em = null, lote_aviso = null,
    descricao_condicoes = format('Primeiro mês por R$ 1, com até %s análises de cada tipo. %sº lote: %s vagas, até %s ou até acabarem. Depois, o valor normal do plano por mês, no mesmo cartão. Cancele quando quiser, sem multa. Só para quem nunca assinou, uma vez por CPF.',
      v.limite_relatorios, v.lote_numero + 1, p_vagas, to_char(p_ate, 'DD/MM'))
   where id = v.id;
  return jsonb_build_object('codigo', v.codigo, 'lote', v.lote_numero + 1, 'vagas', p_vagas, 'ate', p_ate);
end $function$;

-- Abertura só por data (campanha do WhatsApp/e-mail): sem lote. Não mexe num lote que esteja vendendo.
create or replace function public.oferta_entrada_abrir(p_dias integer default 7) returns text
language sql security invoker set search_path to 'public' as $f$
  -- Regra de negócio aplicada aqui: plano.oferta_entrada
  update links_promo set ativo = true, validade_ate = (((now() at time zone 'America/Sao_Paulo')::date + p_dias + 1)::timestamp at time zone 'America/Sao_Paulo'),
    lote_vagas = null, lote_inicio = null, lote_esgotado_em = null, lote_aviso = null,
    descricao_condicoes = 'Primeiro mês por R$ 1, com até 3 análises de cada tipo. Depois, o valor normal do plano por mês, no mesmo cartão. Cancele quando quiser, sem multa. Só para quem nunca assinou, uma vez por CPF.'
   where so_primeira_vez and p_dias between 1 and 60
     and not (ativo and lote_vagas is not null and validade_ate > now() and lote_esgotado_em is null) returning codigo;
$f$;

create or replace function public.promo_plano_preco(p_codigo text, p_user_id uuid, p_plano text)
 returns jsonb language plpgsql security definer set search_path to 'public' as $function$
declare v public.links_promo%rowtype; v_role text; v_cpf text; v_pago timestamptz; v_ant text; v_lote jsonb;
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
    -- Lote: trava a linha da oferta para dois cadastros ao mesmo tempo não passarem do limite anunciado.
    if v.lote_vagas is not null then
      perform 1 from public.links_promo where id = v.id for update;
      v_lote := public.oferta_entrada_lote(p_user_id);
      if (v_lote->>'esgotado')::boolean or (v_lote->>'vendidas')::int + (v_lote->>'em_andamento')::int >= v.lote_vagas then
        return jsonb_build_object('ok', false, 'motivo', case when (v_lote->>'esgotado')::boolean then 'lote_esgotado' else 'lote_em_andamento' end);
      end if;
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

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
select chave, valor || '{"lote_vagas":50}'::jsonb,
       'Investidor Pro por R$ 1 no primeiro mês e valor normal a partir do segundo (dono, 30/12): só para quem nunca assinou, uma vez por CPF, no cartão (Mercado Pago), até 3 análises de cada tipo no primeiro mês. Nasce desligada. Nas redes se chama promoção de aniversário e abre em lotes de 50 vagas com data final (dono, 01/01/2027): oferta_entrada_abrir_lote(data); cheio o lote, o checkout recusa e o próximo só abre com ok do dono. oferta_entrada_abrir(dias) abre só por data, sem lote.',
       array['promo_plano_preco','limite_ia_efetivo','oferta_entrada_abrir','oferta_entrada_abrir_lote','oferta_entrada_lote'], ativo
  from public.regra_negocio where chave = 'plano.oferta_entrada'
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, aplicada_por = excluded.aplicada_por;

-- A auditoria de regras procura a chave da regra no corpo da função: só acrescenta o comentário, o comportamento não muda.
do $m$
declare f text;
begin
  f := pg_get_functiondef('public.limite_ia_efetivo'::regproc);
  if position('plano.oferta_entrada' in f) = 0 then
    execute regexp_replace(f, '(AS \$function\$\n)', E'\\1  -- Regras: plano.oferta_entrada, assessoria.inclui_combo, investidor_pro.inclui_veiculos\n');
  end if;
  f := pg_get_functiondef('public.promo_plano_preco'::regproc);
  if position('plano.oferta_entrada' in f) = 0 then execute regexp_replace(f, '(AS \$function\$\n)', E'\\1-- Regra: plano.oferta_entrada\n'); end if;
  f := pg_get_functiondef('public.oferta_entrada_lote'::regproc);
  if position('plano.oferta_entrada' in f) = 0 then execute regexp_replace(f, '(AS \$function\$\n)', E'\\1-- Regra: plano.oferta_entrada\n'); end if;
end $m$;
