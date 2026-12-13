-- #603 (13/12): lentidão do banco. Os statement timeouts que sobraram depois do cache do Admin (20261212s) são
-- LEITURA A FRIO da imoveis_leilao, não plano ruim. Medido em 13/12:
--   acervo_cidades_uf('SP')  11.573 ms na 1ª chamada → 39 ms na 2ª (mesma função, mesmo plano)
--   wa_acervo_resumo('SP')   10.135 ms → 544 ms
-- A instância tem shared_buffers de 256 MB para um banco de 2 GB (acerto de cache no heap: 93%), e só 47% das
-- páginas da imoveis_leilao estão "all-visible" — os lotes ATIVOS são justamente os que mudam, então índice
-- só-de-índice não resolveria. Quem paga a leitura fria é o visitante (o Googlebot nas páginas /leiloes/:uf) e
-- o respondedor do WhatsApp.
--
-- 1) acervo_cidades_uf: um RETRATO de todas as UFs numa passada só, gravado em cache_resumo pelo mesmo aquecedor
--    do Admin (health-check 2×/dia + monitor-fontes 1×/dia, service_role com 45 s). A função pública lê o
--    retrato; se ele faltar ou passar de 26 h, calcula na hora como antes (nunca devolve vazio por cache velho:
--    vazio aqui vira NOINDEX da página do estado — ver api/publico.js paginaUF).
-- 2) wa_acervo_resumo: o CTE `base` copiava a linha INTEIRA (i.*, com descrição, fotos, pontos_proximos) e era
--    lido 14 vezes. Agora leva só as 13 colunas usadas. Mesma saída.

create or replace function public.acervo_cidades_calcular()
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select coalesce(jsonb_object_agg(uf, cidades), '{}'::jsonb)
  from (
    select uf, jsonb_agg(jsonb_build_object('cidade', cidade, 'cidade_norm', cidade_norm, 'total', n) order by n desc) as cidades
      from (
        select upper(estado) as uf, min(cidade) as cidade, cidade_norm, count(*) as n
          from public.imoveis_leilao
         where ativo and coalesce(estado,'') <> ''
           and coalesce(cidade_norm,'') <> '' and coalesce(cidade,'') <> ''
         group by upper(estado), cidade_norm
      ) c
     group by uf
  ) t;
$function$;
revoke all on function public.acervo_cidades_calcular() from public, anon, authenticated;
grant execute on function public.acervo_cidades_calcular() to service_role;

create or replace function public.acervo_cidades_uf(p_uf text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare v jsonb;
begin
  select valor -> upper(p_uf) into v from public.cache_resumo
   where chave = 'acervo_cidades_por_uf' and calculado_em > now() - interval '26 hours';
  if found then
    return coalesce(v, '[]'::jsonb);  -- retrato fresco sem a UF = a UF não tem lote ativo hoje
  end if;
  -- sem retrato (ou velho): cálculo ao vivo, o mesmo de antes
  return (
    select coalesce(jsonb_agg(jsonb_build_object('cidade', cidade, 'cidade_norm', cidade_norm, 'total', n) order by n desc), '[]'::jsonb)
    from (
      select min(cidade) as cidade, cidade_norm, count(*) as n
        from public.imoveis_leilao
       where ativo and upper(estado) = upper(p_uf)
         and coalesce(cidade_norm,'') <> '' and coalesce(cidade,'') <> ''
       group by cidade_norm
    ) t);
end;
$function$;

create or replace function public.cache_resumo_aquecer()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_catalog'
as $function$
declare v jsonb; z int; t0 timestamptz := clock_timestamp(); t1 timestamptz; t2 timestamptz; acervo_ms int; acervo_erro text;
begin
  v := public.indice_cobertura_resumo_calcular();
  insert into public.cache_resumo (chave, valor, calculado_em) values ('indice_cobertura_resumo', v, now())
    on conflict (chave) do update set valor = excluded.valor, calculado_em = excluded.calculado_em;
  t1 := clock_timestamp();
  select count(*) into z from public.fonte_regressao_pendente() where motivo = 'zerou';
  insert into public.cache_resumo (chave, valor, calculado_em) values ('fontes_zeradas', to_jsonb(z), now())
    on conflict (chave) do update set valor = excluded.valor, calculado_em = excluded.calculado_em;
  t2 := clock_timestamp();
  -- isolado: se o retrato das cidades falhar, os dois caches do Admin acima continuam gravados
  begin
    insert into public.cache_resumo (chave, valor, calculado_em)
    values ('acervo_cidades_por_uf', public.acervo_cidades_calcular(), now())
      on conflict (chave) do update set valor = excluded.valor, calculado_em = excluded.calculado_em;
    acervo_ms := round(extract(epoch from clock_timestamp() - t2) * 1000);
  exception when others then
    acervo_erro := sqlerrm;
  end;
  return jsonb_build_object('indice_ms', round(extract(epoch from t1 - t0) * 1000),
                            'zeradas_ms', round(extract(epoch from t2 - t1) * 1000),
                            'fontes_zeradas', z,
                            'acervo_ms', acervo_ms,
                            'acervo_erro', acervo_erro);
end;
$function$;
-- (permissões de cache_resumo_aquecer: as de 20261212s continuam — create or replace preserva os grants)

create or replace function public.wa_acervo_resumo(p_uf text DEFAULT NULL::text, p_cidade_norm text DEFAULT NULL::text, p_tipos text[] DEFAULT NULL::text[], p_valor_min numeric DEFAULT NULL::numeric, p_valor_max numeric DEFAULT NULL::numeric, p_pagamento text DEFAULT NULL::text, p_condominio boolean DEFAULT NULL::boolean)
 returns jsonb
 language sql
 stable security definer
 set search_path to 'public', 'pg_temp'
 set statement_timeout to '6s'
as $function$
  with base as (
    select i.tipo, i.cidade, i.cidade_norm, i.bairro, i.valor_minimo, i.valor_minimo_2, i.valor_avaliacao,
           i.desconto_percentual, i.forma_pagamento, i.nomecondominio, i.modalidade, i.data_fim
      from imoveis_leilao i
     where i.ativo
       and (p_uf is null or upper(i.estado) = upper(p_uf))
       and (p_cidade_norm is null or i.cidade_norm = p_cidade_norm)
       and (p_tipos is null or i.tipo = any(p_tipos))
       and (p_valor_min is null or i.valor_minimo >= p_valor_min)
       and (p_valor_max is null or i.valor_minimo <= p_valor_max)
       and (p_pagamento is null or i.forma_pagamento = p_pagamento)
       and (p_condominio is null or (i.nomecondominio is not null) = p_condominio)
  )
  select jsonb_build_object(
    'filtro', jsonb_build_object('uf', p_uf, 'cidade', p_cidade_norm, 'tipos', p_tipos, 'valor_min', p_valor_min,
                                 'valor_max', p_valor_max, 'pagamento', p_pagamento, 'condominio', p_condominio),
    'total', (select count(*) from base),
    'cidade_nome', (select min(cidade) from base),
    'por_tipo', (select coalesce(jsonb_object_agg(tipo, n), '{}') from (select tipo, count(*) n from base group by 1 order by 2 desc limit 6) t),
    'valor_minimo', (select jsonb_build_object('menor', min(valor_minimo), 'mediana', percentile_cont(0.5) within group (order by valor_minimo), 'maior', max(valor_minimo))
                       from base where valor_minimo > 0),
    'desconto_mediano', (select percentile_cont(0.5) within group (order by desconto_percentual) from base where desconto_percentual between 1 and 95),
    'com_desconto_40_mais', (select count(*) from base where desconto_percentual >= 40),
    'aceita_financiamento', (select count(*) from base where forma_pagamento = 'financiado'),
    'em_condominio', (select count(*) from base where nomecondominio is not null),
    'judicial', (select count(*) from base where modalidade = 'judicial'),
    'encerram_em_30_dias', (select count(*) from base where data_fim between current_date and current_date + 30),
    'com_data_conhecida', (select count(*) from base where data_fim is not null),
    'bairros', (select coalesce(jsonb_agg(jsonb_build_object('bairro', bairro, 'n', n)), '[]') from (
                  select initcap(lower(bairro)) bairro, count(*) n from base where p_cidade_norm is not null and nullif(trim(bairro), '') is not null
                   group by 1 order by 2 desc limit 6) b),
    'cidades', (select coalesce(jsonb_agg(jsonb_build_object('cidade', cidade, 'n', n)), '[]') from (
                  select min(cidade) cidade, count(*) n from base where p_cidade_norm is null group by cidade_norm order by 2 desc limit 6) c),
    'exemplos', (select coalesce(jsonb_agg(e), '[]') from (select * from (
                  select distinct on (tipo, bairro, lance) tipo, bairro, cidade, lance as lance_minimo, valor_avaliacao,
                         round(100 * (1 - lance / valor_avaliacao))::int as desconto_pct, forma_pagamento, modalidade
                    from (select tipo, initcap(lower(bairro)) bairro, cidade, valor_avaliacao, forma_pagamento, modalidade,
                                 coalesce(nullif(valor_minimo_2, 0), valor_minimo) lance from base) x
                   where lance > 0 and valor_avaliacao > lance and lance / valor_avaliacao > 0.05
                   order by tipo, bairro, lance, valor_avaliacao desc) e0
                 order by e0.desconto_pct desc limit 3) e)
  );
$function$;
