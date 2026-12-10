-- 10/12 (dono): a IA do WhatsApp responde "quantos imóveis tem em X" com o ACERVO de verdade.
-- Só agregados + até 3 exemplos SEM endereço (bairro, tipo, valores, desconto) — o lote completo fica
-- na plataforma, atrás do cadastro. Chamada só pelo servidor (api/_wa-acervo.js, service key).
-- p_cidade_norm já vem normalizado do JS (minúsculo, sem acento, sem espaço = imoveis_leilao.cidade_norm).
create or replace function public.wa_acervo_resumo(
  p_uf text default null,
  p_cidade_norm text default null,
  p_tipos text[] default null,
  p_valor_min numeric default null,
  p_valor_max numeric default null,
  p_pagamento text default null,
  p_condominio boolean default null
) returns jsonb
language sql stable security definer set search_path = public, pg_temp
set statement_timeout = '6s'
as $$
  with base as (
    select i.* from imoveis_leilao i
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
    -- data_fim cobre ~60% do acervo (praca*_fim, <1%): o número vem com o tamanho da amostra para a IA não
    -- dizer "nenhum leilão este mês" quando o que falta é a data (forma nº 10).
    'encerram_em_30_dias', (select count(*) from base where data_fim between current_date and current_date + 30),
    'com_data_conhecida', (select count(*) from base where data_fim is not null),
    'bairros', (select coalesce(jsonb_agg(jsonb_build_object('bairro', bairro, 'n', n)), '[]') from (
                  select initcap(lower(bairro)) bairro, count(*) n from base where p_cidade_norm is not null and nullif(trim(bairro), '') is not null
                   group by 1 order by 2 desc limit 6) b),
    'cidades', (select coalesce(jsonb_agg(jsonb_build_object('cidade', cidade, 'n', n)), '[]') from (
                  select min(cidade) cidade, count(*) n from base where p_cidade_norm is null group by cidade_norm order by 2 desc limit 6) c),
    'exemplos', (select coalesce(jsonb_agg(e), '[]') from (select * from (
                  -- menor lance = 2ª praça quando houver; desconto CALCULADO dos valores (o campo gravado às vezes é o
                  -- da outra praça e não bate com o valor exibido); distinct tira o mesmo lote repetido.
                  select distinct on (tipo, bairro, lance) tipo, bairro, cidade, lance as lance_minimo, valor_avaliacao,
                         round(100 * (1 - lance / valor_avaliacao))::int as desconto_pct, forma_pagamento, modalidade
                    from (select tipo, initcap(lower(bairro)) bairro, cidade, valor_avaliacao, forma_pagamento, modalidade,
                                 coalesce(nullif(valor_minimo_2, 0), valor_minimo) lance from base) x
                   where lance > 0 and valor_avaliacao > lance and lance / valor_avaliacao > 0.05
                   order by tipo, bairro, lance, valor_avaliacao desc) e0
                 order by e0.desconto_pct desc limit 3) e)
  );
$$;
revoke all on function public.wa_acervo_resumo(text, text, text[], numeric, numeric, text, boolean) from public, anon, authenticated;
comment on function public.wa_acervo_resumo(text, text, text[], numeric, numeric, text, boolean) is
  'Resumo do acervo para a IA do WhatsApp (api/_wa-acervo.js): agregados e 3 exemplos sem endereço. Só service role.';
