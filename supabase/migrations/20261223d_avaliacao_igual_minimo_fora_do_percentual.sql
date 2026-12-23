-- ============================================================================
-- AVALIAÇÃO = MÍNIMO NÃO É AVALIAÇÃO (23/12)
--
-- Ao conferir na página do lote o "maior disputa" da revista de janeiro (casa em Araraquara, Mega, "283% da
-- avaliação"), a avaliação real era R$ 582.000; o acervo tinha R$ 72.500, que é o mínimo. Medido: 3.890 de 5.610
-- lotes da Mega e boa parte da ZUK têm valor_avaliacao = valor_minimo, e eles eram 465 dos 832 arremates com
-- valor do mês. A "mediana de 100% da avaliação" que a revista explicava como "leilão de banco" media o lance
-- sobre o MÍNIMO (forma nº 10). Sem esses lotes: mediana 64%, 37% saem a 70%+ e 6% abaixo de 50%.
--
-- Correção: percentual sobre a avaliação só onde ela difere do mínimo; a disputa (acima do mínimo, vezes o
-- mínimo, até 3x) continua usando todos, porque o mínimo é conhecido. As contagens de arrematados não mudam.
-- Lance mais de 10% abaixo do mínimo também sai do percentual: em 23/12 o "maior desconto" era um apartamento
-- em Franca (BIASI) "arrematado" por R$ 105,6 mil com mínimo de R$ 170 mil — erro de captura, não arremate.
-- A captura que grava o mínimo nos dois campos fica como pendência (o parser da Mega/ZUK).
-- ============================================================================

create or replace function public.revista_destaques(p_dias integer default 30)
 returns jsonb language plpgsql stable set search_path to 'public'
as $function$
declare v jsonb; desde timestamptz := now() - make_interval(days => p_dias);
begin
  if current_user not in ('postgres', 'service_role') then raise exception 'somente servidor'; end if;
  with base as (
    select tipo, cidade, upper(estado) uf, bairro, modalidade, resultado_leilao r, valor_avaliacao a, valor_minimo m, valor_lance_vencedor l, qtd_lances q
      from imoveis_leilao where resultado_apurado_em >= desde and resultado_leilao in ('vendido', 'sem_lance')
    union all
    select tipo, cidade, upper(estado), bairro, modalidade, resultado_leilao, valor_avaliacao, valor_minimo, valor_lance_vencedor, qtd_lances
      from imoveis_leilao_arquivo where resultado_apurado_em >= desde and resultado_leilao in ('vendido', 'sem_lance')),
  -- Percentual sobre a avaliação SÓ onde a avaliação é conhecida: avaliação = mínimo é o leiloeiro (ZUK, Mega)
  -- publicando só o mínimo, e a captura gravando-o nos dois campos (23/12: 465 de 832 arremates do mês).
  vend as (select *, l / a pct from base where r = 'vendido' and a > 0 and l > 0 and l between a * 0.05 and a * 3
                                         and a is distinct from m and (coalesce(m, 0) = 0 or l >= m * 0.9)),
  -- Disputa se mede contra o MÍNIMO, que é conhecido mesmo quando a avaliação não é.
  -- Teto de 3x o mínimo, o mesmo dos 300% da avaliação: acima disso, em 23/12, o caso do topo era erro de captura
  -- (Goiânia, R$ 4,4 mi por 195 m², sem avaliação). O caso real conferido (Araraquara, 61 lances) deu 2,8x.
  vmin as (select * from base where r = 'vendido' and m > 0 and l > 0 and l <= m * 3),
  vb as (select veiculo_titulo, uf, tipo_veiculo, r, f, l from (
           select coalesce(nullif(trim(concat_ws(' ', marca, modelo, ano_modelo)), ''), titulo) veiculo_titulo, upper(estado) uf,
                  tipo_veiculo, resultado_leilao r, valor_fipe f, valor_lance_vencedor l
             from veiculos_leilao where resultado_apurado_em >= desde and resultado_leilao in ('vendido', 'sem_lance')) z),
  vv as (select *, l / f pct from vb where r = 'vendido' and f > 0 and l > 0 and l between f * 0.05 and f * 3)
  select jsonb_build_object(
    'em', (now() at time zone 'America/Sao_Paulo')::date, 'dias', p_dias,
    'imoveis', jsonb_build_object(
      'encerrados', (select count(*) from base),
      'vendidos', (select count(*) from base where r = 'vendido'),
      'com_valor', (select count(*) from vend),
      'mediana_pct', (select round((percentile_cont(0.5) within group (order by pct))::numeric * 100) from vend),
      'acima_minimo', (select count(*) from vmin where l > m * 1.001),
      'faixas', (select jsonb_agg(jsonb_build_array(f, n) order by o) from (
                  select case when pct < .4 then 'até 40%' when pct < .5 then '40 a 50%' when pct < .6 then '50 a 60%'
                              when pct < .7 then '60 a 70%' when pct < .8 then '70 a 80%' when pct <= 1 then '80 a 100%' else 'acima de 100%' end f,
                         min(pct) o, count(*) n from vend group by 1) x),
      'modalidades', (select jsonb_agg(jsonb_build_array(x.mod, x.vendidos, x.encerrados,
                         (select round((percentile_cont(0.5) within group (order by pct))::numeric * 100) from vend where coalesce(vend.modalidade, 'outra') = x.mod))
                         order by x.encerrados desc) from (
                  select coalesce(modalidade, 'outra') mod, count(*) filter (where r = 'vendido') vendidos, count(*) encerrados
                    from base group by 1) x),
      'ufs', (select jsonb_agg(jsonb_build_array(uf, vendidos, encerrados) order by vendidos desc) from (
                  select uf, count(*) filter (where r = 'vendido') vendidos, count(*) encerrados from base
                   where uf ~ '^[A-Z]{2}$' group by uf having count(*) >= 30 order by 2 desc limit 6) x),
      'mais_caro', (select jsonb_build_object('tipo', tipo, 'cidade', cidade, 'uf', uf, 'bairro', bairro, 'modalidade', modalidade, 'avaliacao', round(a), 'lance', round(l), 'pct', round(pct * 100))
                      from vend where tipo in ('apartamento', 'casa') order by l desc limit 1),
      'maior_desconto', (select jsonb_build_object('tipo', tipo, 'cidade', cidade, 'uf', uf, 'bairro', bairro, 'modalidade', modalidade, 'avaliacao', round(a), 'lance', round(l), 'pct', round(pct * 100))
                      from vend where tipo in ('apartamento', 'casa') and a >= 150000 and pct >= 0.25 order by pct limit 1),
      'maior_disputa', (select jsonb_build_object('tipo', tipo, 'cidade', cidade, 'uf', uf, 'bairro', bairro, 'modalidade', modalidade,
                          'avaliacao', case when a is distinct from m and a > 0 then round(a) end, 'minimo', round(m), 'lance', round(l),
                          'pct', case when a is distinct from m and a > 0 then round(l / a * 100) end,
                          'vezes_minimo', round(l / m, 1), 'lances', q)
                      from vmin where m >= 50000 and l > m * 1.001 order by l / m desc limit 1)),
    'veiculos', jsonb_build_object(
      'encerrados', (select count(*) from vb),
      'vendidos', (select count(*) from vb where r = 'vendido'),
      'com_valor', (select count(*) from vv),
      'mediana_pct', (select round((percentile_cont(0.5) within group (order by pct))::numeric * 100) from vv),
      'faixas', (select jsonb_agg(jsonb_build_array(f, n) order by o) from (
                  select case when pct < .3 then 'até 30%' when pct < .4 then '30 a 40%' when pct < .5 then '40 a 50%'
                              when pct < .6 then '50 a 60%' when pct < .7 then '60 a 70%' when pct <= 1 then '70 a 100%' else 'acima de 100%' end f,
                         min(pct) o, count(*) n from vv group by 1) x),
      'tipos', (select jsonb_agg(jsonb_build_array(t, n, med) order by n desc) from (
                  select coalesce(tipo_veiculo, 'outro') t, count(*) n, round((percentile_cont(0.5) within group (order by pct))::numeric * 100) med
                    from vv group by 1 order by 2 desc limit 5) x),
      'mais_caro', (select jsonb_build_object('veiculo', veiculo_titulo, 'uf', uf, 'fipe', round(f), 'lance', round(l), 'pct', round(pct * 100)) from vv order by l desc limit 1),
      'maior_desconto', (select jsonb_build_object('veiculo', veiculo_titulo, 'uf', uf, 'fipe', round(f), 'lance', round(l), 'pct', round(pct * 100)) from vv where f >= 30000 and pct >= 0.15 order by pct limit 1)))
    into v;
  return v;
end $function$;

create or replace function public.mercado_resultado_registrar(p_desde date default (now() at time zone 'America/Sao_Paulo')::date - 35)
 returns integer language plpgsql set search_path to 'public'
as $function$
declare n integer;
begin
  if current_user not in ('postgres', 'service_role') then raise exception 'somente servidor'; end if;
  -- `imoveis_leilao.data_leilao` é TEXTO (ISO com ou sem hora, conforme a fonte): só os 10
  -- primeiros caracteres no formato aaaa-mm-dd viram data; o resto cai na data da apuração.
  with im as (
    select i.modalidade, i.resultado_leilao r, case when i.valor_minimo > 0 and i.valor_lance_vencedor < i.valor_minimo * 0.9 then null else nullif(i.valor_avaliacao, i.valor_minimo) end a, i.valor_lance_vencedor l, i.qtd_lances q,
           coalesce(case when d2 <= ap then d2 end, case when d1 <= ap then d1 end, ap) dia
      from (select *, (data_leilao_2 at time zone 'America/Sao_Paulo')::date d2,
                   case when data_leilao ~ '^\d{4}-\d{2}-\d{2}' then left(data_leilao, 10)::date end d1,
                   (resultado_apurado_em at time zone 'America/Sao_Paulo')::date ap
              from (select modalidade, resultado_leilao, valor_avaliacao, valor_minimo, valor_lance_vencedor, qtd_lances, data_leilao, data_leilao_2, resultado_apurado_em
              from imoveis_leilao where resultado_apurado_em >= p_desde and resultado_leilao in ('vendido', 'sem_lance')
            union all
            select modalidade, resultado_leilao, valor_avaliacao, valor_minimo, valor_lance_vencedor, qtd_lances, data_leilao, data_leilao_2, resultado_apurado_em
              from imoveis_leilao_arquivo where resultado_apurado_em >= p_desde and resultado_leilao in ('vendido', 'sem_lance')) u) i),
  ve as (
    select v.modalidade, v.resultado_leilao r, v.valor_fipe a, v.valor_lance_vencedor l, v.qtd_lances q,
           (case when v.data_leilao <= v.resultado_apurado_em then v.data_leilao else v.resultado_apurado_em end at time zone 'America/Sao_Paulo')::date dia
      from veiculos_leilao v where v.resultado_apurado_em >= p_desde and v.resultado_leilao in ('vendido', 'sem_lance')),
  base as (
    select 'imovel' classe, coalesce(modalidade, 'outra') modalidade, r, a, l, q, dia from im
    union all
    select 'veiculo', coalesce(modalidade, 'outra'), r, a, l, q, dia from ve),
  b as (
    select *, case when r = 'vendido' and a > 0 and l > 0 and l between a * 0.05 and a * 3 then l / a end pct from base where dia >= p_desde),
  agg as (
    select dia, classe, modalidade,
           count(*) encerrados, count(*) filter (where r = 'vendido') vendidos, count(pct) com_valor,
           count(*) filter (where pct < 0.4) ate_40, count(*) filter (where pct >= 0.4 and pct < 0.5) de_40_a_50,
           count(*) filter (where pct >= 0.5 and pct < 0.7) de_50_a_70, count(*) filter (where pct >= 0.7) de_70_mais,
           coalesce(sum(pct), 0) soma_pct,
           count(q) filter (where r = 'vendido') com_lances, coalesce(sum(q) filter (where r = 'vendido'), 0) soma_lances  -- média de lances só entre arrematados
      from b group by 1, 2, 3)
  insert into mercado_resultado_dia as t (dia, classe, modalidade, encerrados, vendidos, com_valor, ate_40, de_40_a_50, de_50_a_70, de_70_mais, soma_pct, com_lances, soma_lances, atualizado_em)
  select dia, classe, modalidade, encerrados, vendidos, com_valor, ate_40, de_40_a_50, de_50_a_70, de_70_mais, soma_pct, com_lances, soma_lances, now() from agg
  on conflict (dia, classe, modalidade) do update set
    encerrados = excluded.encerrados, vendidos = excluded.vendidos, com_valor = excluded.com_valor,
    ate_40 = excluded.ate_40, de_40_a_50 = excluded.de_40_a_50, de_50_a_70 = excluded.de_50_a_70, de_70_mais = excluded.de_70_mais,
    soma_pct = excluded.soma_pct, com_lances = excluded.com_lances, soma_lances = excluded.soma_lances, atualizado_em = now();
  get diagnostics n = row_count;
  return n;
end $function$;

-- O lote que revelou o defeito: avaliação conferida na página do leiloeiro em 23/12.
do $$ begin
  update public.imoveis_leilao set valor_avaliacao = 582000
   where url_lote = 'https://www.megaleiloes.com.br/imoveis/casas/sp/araraquara/casa-221-m2-vila-santana-araraquara-sp-x132314'
     and valor_avaliacao = 72500;
end $$;

select public.mercado_resultado_registrar('2026-09-01');
