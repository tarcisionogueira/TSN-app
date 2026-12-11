-- REDE (NÍVEIS + BÔNUS INFINITO) POR SPLIT NO ASAAS (11/12, dono: "essa transferência do dia 10 de
-- cada mês, deixar para quem não criar a conta do Asaas apenas").
--
-- Até 11/12 só a indicação DIRETA ia por split; níveis da rede e bônus infinito caíam no saldo e
-- saíam no saque do dia 10. Agora, quem tem carteira Asaas ativa recebe a rede na compensação.
--
--   · `rede_curso_calcular` é o CÁLCULO da rede (o mesmo percurso de distribuir_comissao_rede_curso,
--     agora num lugar só): quem recebe, nível e valor. A distribuição passa a usá-lo.
--   · `rede_split_previsto` (na criação da cobrança) soma o previsto por pessoa e devolve só quem
--     tem carteira ativa e cabe no teto do mês (mesma regra do split direto).
--   · `rede_split_conciliar` (na confirmação) grava o saque 'repassado_split' do que foi pelo
--     Asaas. Os créditos da rede continuam lançados como sempre; o saque abate exatamente o que o
--     Asaas já pagou. Previsão diferente do devido (elegibilidade mudou no meio) = a diferença fica
--     no saldo, positiva ou negativa, e é acertada nos próximos repasses.

alter table public.compras_produtos add column if not exists split_rede jsonb;

-- 1) O cálculo, sem gravar nada. INVOKER: dentro de distribuir/confirmar (definer) roda com o dono;
-- chamado direto do navegador, a RLS de perfis só deixa ver o próprio perfil.
create or replace function public.rede_curso_calcular(p_direto uuid, p_valor numeric)
returns table (beneficiario uuid, nivel int, infinito boolean, pct numeric, valor numeric)
language plpgsql stable set search_path to 'public'
as $function$
-- Regra 'comissao.rede_escopo' (16/10): curso tem rede; e-book não (quem chama filtra o tipo).
declare
  v_cur uuid; v_role text; v_next uuid; v_aceite timestamptz;
  v_ativo boolean; v_inad timestamptz; v_venc date; v_elegivel boolean;
  v_nivel int := 0; v_pct numeric; v_valor_com numeric; v_hops int := 0; v_maxdepth int;
  v_max int := (select coalesce(max(c.nivel),5) from public.comissao_regras c where c.ativo and c.tipo = 'produto');
  v_inf numeric; v_inf_pago numeric := 0; v_inf_com numeric;
  v_empresa uuid := (select empresa_uid from public.rank_config where id = 1);
begin
  if p_direto is null or coalesce(p_valor,0) <= 0 then return; end if;
  v_cur := p_direto;
  while v_cur is not null and v_hops < 30 loop
    v_hops := v_hops + 1;
    select p.role, p.indicado_por, p.parceiro_aceite_em, p.ativo, p.inadimplente_desde, p.plano_vencimento
      into v_role, v_next, v_aceite, v_ativo, v_inad, v_venc
      from public.perfis p where p.id = v_cur;
    v_elegivel := v_cur = v_empresa or (public.pode_ganhar_comissao(v_role) and v_aceite is not null
       and coalesce(v_ativo, true) and v_inad is null and (v_venc is null or v_venc >= current_date));

    if v_cur = p_direto then
      v_nivel := 1;
    elsif v_elegivel then
      v_nivel := v_nivel + 1;
      if v_nivel <= v_max then
        v_maxdepth := case when public.eh_pagante(v_role) then v_max
                            else coalesce((public.regra('comissao.profundidade_por_papel')->>'explorador_max_nivel')::int, 1) end;
        if v_nivel <= v_maxdepth then
          select c.pct into v_pct from public.comissao_regras c where c.tipo = 'produto' and c.nivel = v_nivel and c.ativo;
          if coalesce(v_pct,0) > 0 then
            v_valor_com := round(p_valor * v_pct / 100.0, 2);
            if v_valor_com > 0 then
              beneficiario := v_cur; nivel := v_nivel; infinito := false; pct := v_pct; valor := v_valor_com;
              return next;
            end if;
          end if;
        end if;
      end if;
    end if;

    if v_elegivel then
      select coalesce(cr.bonus_infinito_pct, 0) into v_inf
        from public.perfis pp left join public.comissao_ranks cr on cr.rank_key = pp.rank_key where pp.id = v_cur;
      if coalesce(v_inf,0) > v_inf_pago then
        v_inf_com := round(p_valor * (v_inf - v_inf_pago) / 100.0, 2);
        if v_inf_com > 0 then
          beneficiario := v_cur; nivel := v_nivel; infinito := true; pct := v_inf - v_inf_pago; valor := v_inf_com;
          return next;
        end if;
        v_inf_pago := v_inf;
      end if;
    end if;
    v_cur := v_next;
  end loop;
end; $function$;

-- 2) A distribuição grava o que o cálculo devolve (mesmos origem_id, tipos e textos de antes).
create or replace function public.distribuir_comissao_rede_curso(p_direto uuid, p_comprador uuid, p_valor numeric, p_gateway_payment_id text)
returns jsonb
language plpgsql security definer set search_path to 'public'
as $function$
-- Regra 'comissao.rede_escopo' (16/10): curso tem rede; e-book não (quem chama filtra o tipo).
declare
  r record; v_oid text; v_total numeric := 0; v_pagos jsonb := '[]'::jsonb; v_niveis int := 0;
begin
  if p_direto is null or p_comprador is null or coalesce(p_valor,0) <= 0 or coalesce(p_gateway_payment_id,'') = ''
  then return jsonb_build_object('ok', false, 'erro', 'parametros'); end if;

  for r in select * from public.rede_curso_calcular(p_direto, p_valor) loop
    v_niveis := greatest(v_niveis, r.nivel);
    if not r.infinito then
      v_oid := p_gateway_payment_id || '-prod-n' || r.nivel;
      if not exists (select 1 from public.saldo_lancamentos where origem_id = v_oid and tipo = 'comissao_rede') then
        insert into public.comissoes (beneficiario_id, cliente_id, tipo, origem, referencia, valor_base, percentual, valor_comissao, competencia, status, gateway_payment_id, gateway)
          values (r.beneficiario, p_comprador, 'rede_n'||r.nivel, 'produto', 'Comissão de rede nível '||r.nivel||' (curso)', p_valor, r.pct, r.valor, current_date, 'pendente', p_gateway_payment_id, 'rede');
        insert into public.saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
          values (r.beneficiario, 'comissao_rede', r.valor, 'produto', v_oid, 'Comissão nível '||r.nivel||' (curso)', 'disponivel');
        v_total := v_total + r.valor;
        v_pagos := v_pagos || jsonb_build_object('nivel', r.nivel, 'beneficiario', r.beneficiario, 'pct', r.pct, 'valor', r.valor);
      end if;
    else
      v_oid := p_gateway_payment_id || '-prod-inf' || r.nivel;
      if not exists (select 1 from public.saldo_lancamentos where origem_id = v_oid and tipo = 'comissao_infinito') then
        insert into public.comissoes (beneficiario_id, cliente_id, tipo, origem, referencia, valor_base, percentual, valor_comissao, competencia, status, gateway_payment_id, gateway)
          values (r.beneficiario, p_comprador, 'infinito', 'produto', 'Bônus infinito (liderança) — curso', p_valor, r.pct, r.valor, current_date, 'pendente', p_gateway_payment_id, 'rede');
        insert into public.saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
          values (r.beneficiario, 'comissao_infinito', r.valor, 'produto', v_oid, 'Bônus infinito (curso)', 'disponivel');
        v_total := v_total + r.valor;
        v_pagos := v_pagos || jsonb_build_object('infinito', true, 'beneficiario', r.beneficiario, 'pct', r.pct, 'valor', r.valor);
      end if;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'total', v_total, 'niveis', v_niveis, 'detalhe', v_pagos);
end; $function$;

-- 3) Previsão na criação da cobrança. SECURITY INVOKER: só a service key enxerga parceiro_split.
create or replace function public.rede_split_previsto(p_compra_id uuid, p_base numeric)
returns jsonb
language plpgsql stable set search_path to 'public'
as $function$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto, comissao.rede_escopo
declare
  v_c record; v_ref uuid; v_regra jsonb; v_teto numeric; v_out jsonb := '[]'::jsonb; r record;
begin
  select valor into v_regra from regra_negocio where chave = 'comissao.split_asaas_direto' and ativo;
  if v_regra is null or not coalesce((v_regra->>'ativo')::boolean, true)
     or not coalesce((v_regra->>'inclui_rede')::boolean, false) then return v_out; end if;
  select user_id, ref_codigo, coalesce(comissao_pct,0) pct, produto_tipo into v_c from compras_produtos where id = p_compra_id;
  if v_c.produto_tipo is distinct from 'curso' or coalesce(v_c.ref_codigo,'') = '' or v_c.pct <= 0 or coalesce(p_base,0) <= 0 then
    return v_out;
  end if;
  select id into v_ref from perfis where codigo_indicacao = v_c.ref_codigo and id <> v_c.user_id limit 1;
  if v_ref is null then return v_out; end if;
  v_teto := coalesce((regra('saque.teto_sem_nf')->>'valor')::numeric, 2500);

  for r in
    select k.beneficiario, sum(k.valor) valor, s.wallet_id, p.role
      from rede_curso_calcular(v_ref, p_base) k
      join parceiro_split s on s.user_id = k.beneficiario and s.ativo
      join perfis p on p.id = k.beneficiario
     group by k.beneficiario, s.wallet_id, p.role
  loop
    if r.role in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual')
       or saque_sacado_na_janela(r.beneficiario) + r.valor <= v_teto then
      v_out := v_out || jsonb_build_object('user_id', r.beneficiario, 'wallet_id', r.wallet_id, 'valor', round(r.valor, 2));
    end if;
  end loop;
  return v_out;
end; $function$;

-- 4) Conciliação na confirmação (chamada por confirmar_compra_produto, que é definer).
create or replace function public.rede_split_conciliar(p_compra_id uuid, p_gateway text, p_gateway_payment_id text)
returns jsonb
language plpgsql set search_path to 'public'
as $function$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto
declare v_split jsonb; e jsonb; v_oid text; v_n int := 0;
begin
  if p_gateway <> 'asaas' or coalesce(p_gateway_payment_id,'') = '' then return jsonb_build_object('ok', true, 'n', 0); end if;
  select split_rede into v_split from compras_produtos where id = p_compra_id;
  if v_split is null or jsonb_typeof(v_split) <> 'array' then return jsonb_build_object('ok', true, 'n', 0); end if;
  for e in select * from jsonb_array_elements(v_split) loop
    continue when coalesce((e->>'valor')::numeric, 0) <= 0;
    v_oid := 'split-rede-' || p_gateway_payment_id || '-' || (e->>'user_id');
    continue when exists (select 1 from saldo_lancamentos where origem_id = v_oid);
    insert into saldo_lancamentos (user_id, tipo, valor, origem_tipo, origem_id, descricao, status)
      values ((e->>'user_id')::uuid, 'saque', -((e->>'valor')::numeric), 'produto', v_oid,
              'Repasse automatico na conta Asaas (split da rede)', 'repassado_split');
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'n', v_n);
end; $function$;

-- 5) A regra ganha a chave `inclui_rede` (desligar = rede volta ao dia 10 para todos).
update public.regra_negocio
   set valor = valor || jsonb_build_object('inclui_rede', true, 'escopo', 'indicacao_direta_e_rede'),
       descricao = coalesce(descricao, '') || ' Desde 11/12 (dono): níveis da rede e bônus infinito de curso também vão por split para quem tem carteira Asaas ativa; o saque do dia 10 fica só para quem não tem conta Asaas ou passou do teto.',
       aplicada_por = (select array_agg(distinct x) from unnest(coalesce(aplicada_por, '{}') || array['rede_split_previsto','rede_split_conciliar']) x),
       atualizado_em = now()
 where chave = 'comissao.split_asaas_direto';

-- 6) A confirmação passa a conciliar o split da rede (logo depois da coprodução). Troca de trecho
-- com trava: se o corpo vigente não tiver o trecho esperado, a migração ABORTA em vez de seguir.
do $do$
declare v_def text := pg_get_functiondef('public.confirmar_compra_produto'::regproc);
        v_ancora text := E'  if v_tipo = ''curso'' then\n    select concede_plano';
        v_novo text;
begin
  if position('rede_split_conciliar' in v_def) > 0 then return; end if;
  if position(v_ancora in v_def) = 0 then raise exception 'confirmar_compra_produto: trecho esperado não encontrado'; end if;
  v_novo := replace(v_def, v_ancora,
    E'  -- rede por split (11/12): abate do saldo o que o Asaas já pagou na compensação\n'
    || E'  perform rede_split_conciliar(p_compra_id, p_gateway, p_gateway_payment_id);\n\n' || v_ancora);
  execute v_novo;
end $do$;
