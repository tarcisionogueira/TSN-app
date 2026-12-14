-- 14/12 (dono): a IA do WhatsApp recebeu "casas no bairro Nova Esperança, Feira de Santana, parceladas ou
-- financiadas" e respondeu com a cidade inteira, só "financiado", e o link da Busca (que pede cadastro antes de
-- mostrar). Versão 2 do resumo: filtra por BAIRRO (sem acento, por trecho) e por VÁRIAS formas de pagamento.
-- Nome novo (não sobrecarga): duas assinaturas com os mesmos parâmetros nomeados deixariam o PostgREST ambíguo.
-- A v1 (`wa_acervo_resumo`) fica sem chamador — apagar é do dono.

create or replace function public.wa_norm_texto(t text)
returns text language sql immutable set search_path to 'pg_temp' as $$
  select regexp_replace(lower(translate(coalesce(t, ''),
    'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ', 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC')), '[^a-z0-9]', '', 'g')
$$;

create or replace function public.wa_acervo_resumo_v2(p_uf text default null, p_cidade_norm text default null,
  p_tipos text[] default null, p_valor_min numeric default null, p_valor_max numeric default null,
  p_pagamentos text[] default null, p_condominio boolean default null, p_bairro text default null)
returns jsonb language sql stable security definer
set search_path to 'public', 'pg_temp' set statement_timeout to '6s' as $function$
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
       and (p_pagamentos is null or i.forma_pagamento = any(p_pagamentos))
       and (p_condominio is null or (i.nomecondominio is not null) = p_condominio)
       and (nullif(public.wa_norm_texto(p_bairro), '') is null
            or public.wa_norm_texto(i.bairro) like '%' || public.wa_norm_texto(p_bairro) || '%')
  )
  select jsonb_build_object(
    'filtro', jsonb_build_object('uf', p_uf, 'cidade', p_cidade_norm, 'bairro', p_bairro, 'tipos', p_tipos, 'valor_min', p_valor_min,
                                 'valor_max', p_valor_max, 'pagamentos', p_pagamentos, 'condominio', p_condominio),
    'total', (select count(*) from base),
    'cidade_nome', (select min(cidade) from base),
    'por_tipo', (select coalesce(jsonb_object_agg(tipo, n), '{}') from (select tipo, count(*) n from base group by 1 order by 2 desc limit 6) t),
    'por_pagamento', (select coalesce(jsonb_object_agg(coalesce(forma_pagamento, 'nao_informado'), n), '{}') from (select forma_pagamento, count(*) n from base group by 1) t),
    'valor_minimo', (select jsonb_build_object('menor', min(valor_minimo), 'mediana', percentile_cont(0.5) within group (order by valor_minimo), 'maior', max(valor_minimo))
                       from base where valor_minimo > 0),
    'desconto_mediano', (select percentile_cont(0.5) within group (order by desconto_percentual) from base where desconto_percentual between 1 and 95),
    'com_desconto_40_mais', (select count(*) from base where desconto_percentual >= 40),
    'aceita_financiamento', (select count(*) from base where forma_pagamento = 'financiado'),
    'parcelado_judicial', (select count(*) from base where forma_pagamento = 'hipotecado'),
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

revoke all on function public.wa_acervo_resumo_v2(text, text, text[], numeric, numeric, text[], boolean, text) from public, anon, authenticated;
grant execute on function public.wa_acervo_resumo_v2(text, text, text[], numeric, numeric, text[], boolean, text) to service_role;
