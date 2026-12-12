-- Timeouts do /admin (12/12): "precisa de você" e "cobertura do Índice" estourando 8 s várias vezes ao dia.
--
-- Medido em 12/12: dentro de admin_precisa_de_voce, fonte_regressao_pendente() leva ~11 s; e
-- indice_cobertura_resumo_calcular() ~8,3 s. As duas passam do statement_timeout do `authenticated` (8 s).
--
-- O cache de 6 h de 05/12 (cache_resumo) não resolvia: o RECÁLCULO acontecia na requisição do próprio admin.
-- Vencido o cache, a conta passava de 8 s, a transação caía e a gravação do cache caía JUNTO — ninguém mais
-- conseguia repor, e toda abertura do Admin estourava até alguém sem limite chamar a função.
--
-- Agora: a tela SEMPRE lê o cache (mesmo velho, com `desatualizado: true`); quem recalcula é o servidor
-- (`service_role`, 45 s) pelo health-check (2×/dia) e pelo monitor-fontes-cron (1×/dia), via cache_resumo_aquecer().

create or replace function public.cache_resumo_aquecer()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_catalog'
as $function$
declare v jsonb; z int; t0 timestamptz := clock_timestamp(); t1 timestamptz;
begin
  v := public.indice_cobertura_resumo_calcular();
  insert into public.cache_resumo (chave, valor, calculado_em) values ('indice_cobertura_resumo', v, now())
    on conflict (chave) do update set valor = excluded.valor, calculado_em = excluded.calculado_em;
  t1 := clock_timestamp();
  select count(*) into z from public.fonte_regressao_pendente() where motivo = 'zerou';
  insert into public.cache_resumo (chave, valor, calculado_em) values ('fontes_zeradas', to_jsonb(z), now())
    on conflict (chave) do update set valor = excluded.valor, calculado_em = excluded.calculado_em;
  return jsonb_build_object('indice_ms', round(extract(epoch from t1 - t0) * 1000),
                            'zeradas_ms', round(extract(epoch from clock_timestamp() - t1) * 1000),
                            'fontes_zeradas', z);
end;
$function$;
revoke all on function public.cache_resumo_aquecer() from public, anon, authenticated;
grant execute on function public.cache_resumo_aquecer() to service_role;

-- Leitura: devolve o que houver no cache. Só calcula na hora quando NUNCA houve cálculo (primeira vez).
create or replace function public.indice_cobertura_resumo()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_catalog'
as $function$
declare v jsonb; em timestamptz;
begin
  select valor, calculado_em into v, em from public.cache_resumo where chave = 'indice_cobertura_resumo';
  if v is not null then
    return v || jsonb_build_object('calculado_em', em, 'desatualizado', em < now() - interval '30 hours');
  end if;
  v := public.indice_cobertura_resumo_calcular();
  insert into public.cache_resumo (chave, valor, calculado_em) values ('indice_cobertura_resumo', v, now())
    on conflict (chave) do update set valor = excluded.valor, calculado_em = excluded.calculado_em;
  return v || jsonb_build_object('calculado_em', now(), 'desatualizado', false);
end;
$function$;

-- "Precisa de você": fontes zeradas vêm do cache (até 36 h; mais velho = null, a tela mostra "—", nunca "0").
create or replace function public.admin_precisa_de_voce()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  v_classificar int; v_cb int; v_travados int; v_chamados int; v_zeradas int;
begin
  if not public.is_admin() then
    raise exception 'acesso restrito a administradores' using errcode = '42501';
  end if;

  begin
    select count(*) into v_classificar from conciliacao_lancamento where conta = '9.9' or conta is null;
  exception when others then v_classificar := null; end;

  begin
    select count(*) into v_cb from chargebacks where status = 'aberto';
  exception when others then v_cb := null; end;

  begin
    select count(*) into v_travados from cliente_travou(7);
  exception when others then v_travados := null; end;

  begin
    select count(*) into v_chamados from chamados c
     where c.status = 'aberto' and c.criado_em < now() - interval '3 days'
       and exists (select 1 from chamados_mensagens m where m.chamado_id = c.id and m.autor_tipo = 'cliente');
  exception when others then v_chamados := null; end;

  select (valor #>> '{}')::int into v_zeradas from cache_resumo
   where chave = 'fontes_zeradas' and calculado_em > now() - interval '36 hours';

  return jsonb_build_object(
    'Financeiro',  jsonb_build_object('a_classificar', v_classificar, 'chargebacks', v_cb),
    'Início',      jsonb_build_object('clientes_travados', v_travados, 'chamados_sem_resposta', v_chamados),
    'Operacional', jsonb_build_object('fontes_zeradas', v_zeradas),
    'lido_em', now()
  );
end $function$;
