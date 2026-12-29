-- Dono, 29/12: o Explorador deixa de ter os 3 relatórios grátis (só 16 de 939 contas tinham usado). Fica com busca,
-- salvos e avisos de oportunidades; o relatório é do Investidor Pro. BÔNUS e CRÉDITO já concedidos continuam valendo:
-- consumir_analise_por usa o bônus quando a cota acaba, e o servidor tenta o crédito depois.
create or replace function public.limite_ia(p_role text, p_tipo text)
 returns integer
 language sql
 immutable
as $function$
  -- regra_negocio['explorador.relatorios_gratis']: explorador e papel desconhecido = 0.
  select case
    when p_role = 'admin' then null::int
    when p_tipo = 'indice' then case p_role
      when 'top2' then 3 when 'top2_anual' then 3
      when 'assessorado' then 3 when 'assessorado_anual' then 3
      when 'clube' then 3 when 'clube_anual' then 3
      when 'analista' then 100 when 'advogado' then 100
      else 0 end
    when p_tipo = 'documental' then case p_role
      when 'consultor' then 5
      when 'top2' then 10 when 'top2_anual' then 10
      when 'assessorado' then 10 when 'assessorado_anual' then 10
      when 'clube' then 10 when 'clube_anual' then 10
      when 'analista' then 100 when 'advogado' then 100
      else 0 end
    when p_tipo = 'veiculo' then case p_role
      when 'consultor' then 5
      when 'top2' then 10 when 'top2_anual' then 10
      when 'assessorado' then 10 when 'assessorado_anual' then 10
      when 'clube' then 10 when 'clube_anual' then 10
      when 'analista' then 100 when 'advogado' then 100
      else 0 end
    else case p_role
      when 'consultor' then 5
      when 'top2' then 10 when 'top2_anual' then 10
      when 'assessorado' then 10 when 'assessorado_anual' then 10
      when 'clube' then 10 when 'clube_anual' then 10
      when 'analista' then 100 when 'advogado' then 100
      else 0 end
  end
$function$;

create or replace function public.obter_cota_analise(p_user_id uuid, p_plano text)
 returns table(analises_disponiveis integer, reunioes_disponiveis integer, analises_usadas integer, reunioes_usadas integer, extras_analista integer)
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_limite_analises int;
  v_limite_reunioes int;
  v_mes             date := date_trunc('month', now())::date;
begin
  -- regra_negocio['explorador.relatorios_gratis']: explorador e plano desconhecido = 0.
  v_limite_analises := case p_plano
    when 'top2'        then 10
    when 'assessorado' then 15
    when 'clube'       then 20
    else 0
  end;
  v_limite_reunioes := case p_plano
    when 'explorador'  then 0
    when 'top2'        then 1
    when 'assessorado' then 2
    when 'clube'       then 4
    else 0
  end;

  insert into public.cotas_analise (usuario_id, mes_ref, analises_limite, reunioes_limite)
  values (p_user_id, v_mes, v_limite_analises, v_limite_reunioes)
  on conflict (usuario_id, mes_ref) do nothing;

  return query
    select
      greatest(0, (c.analises_limite + c.extras_analista) - c.analises_usadas),
      greatest(0, c.reunioes_limite - c.reunioes_usadas),
      c.analises_usadas,
      c.reunioes_usadas,
      c.extras_analista
    from public.cotas_analise c
    where c.usuario_id = p_user_id and c.mes_ref = v_mes;
end;
$function$;

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('explorador.relatorios_gratis', '{"mercado": 0, "veiculo": 0, "documental": 0}'::jsonb,
  'Decisão do dono (29/12): o Explorador não gera relatório grátis. Tem busca, imóveis salvos e avisos de oportunidades; relatório é do Investidor Pro (ou por crédito/bônus já concedido). O exemplo público fica em /exemplo.',
  array['limite_ia','obter_cota_analise'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();
