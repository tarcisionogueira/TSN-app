-- #605 (09/12): data/edital dos leilões da Caixa SEM passar pelo detalhe-imovel.asp.
--
-- Desde 29/11 o antirrobô da Caixa (Radware) barra o runner do GitHub, e o enriquecer-datas-cef.yml
-- terminava VERDE sem gravar nada (último enriquecimento: 27/11). Não contornamos o desafio.
--
-- Os leilões SFI da Caixa são conduzidos por leiloeiros que nós JÁ coletamos (Machado, Moraes, LJUD,
-- Baldissera, RJ Leilões, Lance Certo...), e o lote deles traz o NÚMERO DO IMÓVEL da Caixa (13 dígitos)
-- no texto. Medido em 09/12 sobre o acervo: 2.571 lotes CEF casados por esse número, e a data do
-- leiloeiro bate com a data que o detalhe da Caixa dava em 2.565 (as 6 divergências são da Baldissera;
-- por isso exigimos data ÚNICA entre os gêmeos). O valor mínimo das praças também bate.
--
-- O que copia (só onde o lote CEF está sem data): data_leilao, data_leilao_2, valor_minimo,
-- valor_minimo_2 (2ª praça só se <= 1ª — há leiloeiro com a 2ª invertida). E o EDITAL: lotes do mesmo
-- leiloeiro na mesma data são o mesmo edital da Caixa; se outros lotes CEF casados com (leiloeiro, data)
-- já têm o PDF /editais/E[AL]..., o lote herda o edital mais frequente desse grupo.
--
-- SECURITY INVOKER de propósito: quem roda é o pg_cron (postgres) ou a sessão; anon/authenticated não
-- têm UPDATE em imoveis_leilao, então chamar pelo PostgREST não grava nada.
--
-- Rodar em seco: select public.cef_casar_leiloeiro(false);  Aplicar: select public.cef_casar_leiloeiro(true);
create or replace function public.cef_casar_leiloeiro(p_aplicar boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = public
set statement_timeout = '180s'
as $$
declare
  v_alvos int;
  v_casados int;
  v_ambiguos int;
  v_com_edital int;
  v_gravados int := 0;
begin
  -- 1) números de 13 dígitos citados nos lotes ativos dos leiloeiros (uma passada só)
  create temporary table if not exists cef_nums (fonte text, estado text, d1 text, d2 timestamptz, v1 numeric, v2 numeric, num text) on commit drop;
  truncate cef_nums;
  insert into cef_nums
  select o.fonte, o.estado, left(o.data_leilao, 10), o.data_leilao_2, o.valor_minimo, o.valor_minimo_2, m[1]
    from imoveis_leilao o,
         regexp_matches(coalesce(o.descricao,'')||' '||coalesce(o.titulo,'')||' '||coalesce(o.url_lote,''), '(?<!\d)(\d{13})(?!\d)', 'g') m
   where o.ativo and o.fonte not in ('CEF','caixa') and o.data_leilao is not null
     and (coalesce(o.descricao,'')||coalesce(o.titulo,'')||coalesce(o.url_lote,'')) ~ '\d{13}';
  analyze cef_nums;

  -- 2) pares: lote CEF de leilão sem data × lote do leiloeiro que cita o número dele
  create temporary table if not exists cef_par (cef_id uuid, fonte text, d1 text, d2 timestamptz, v1 numeric, v2 numeric) on commit drop;
  truncate cef_par;
  insert into cef_par
  select c.id, n.fonte, n.d1, n.d2, n.v1, n.v2
    from imoveis_leilao c
    join cef_nums n on n.num = substring(c.fonte_id from 5) and n.estado is not distinct from c.estado
   where c.fonte in ('CEF','caixa') and c.ativo and c.modalidade = 'extrajudicial' and c.data_leilao is null;

  select count(*) into v_alvos from imoveis_leilao
   where fonte in ('CEF','caixa') and ativo and modalidade = 'extrajudicial' and data_leilao is null;
  select count(distinct cef_id) into v_casados from cef_par;
  select count(*) into v_ambiguos from (select cef_id from cef_par group by 1 having count(distinct d1) > 1) x;

  -- 3) resultado: data única + edital herdado do grupo (leiloeiro, data)
  create temporary table if not exists cef_res (cef_id uuid, fonte text, d1 text, d2 timestamptz, v1 numeric, v2 numeric, edital text) on commit drop;
  truncate cef_res;
  insert into cef_res
  with unico as (
    select cef_id, min(fonte) fonte, min(d1) d1, min(d2) d2, max(v1) v1, max(v2) v2
      from cef_par group by cef_id having count(distinct d1) = 1
  ), grupo_edital as (
    select fonte, d1, edital from (
      select n.fonte, n.d1, c.link_edital edital,
             row_number() over (partition by n.fonte, n.d1 order by count(*) desc) rk
        from imoveis_leilao c
        join cef_nums n on n.num = substring(c.fonte_id from 5) and n.estado is not distinct from c.estado
       where c.fonte in ('CEF','caixa') and c.ativo and c.link_edital ~* '/editais/E[AL][^/]*\.pdf$'
       group by n.fonte, n.d1, c.link_edital
    ) g where rk = 1
  )
  select u.cef_id, u.fonte, u.d1, u.d2, u.v1, case when u.v2 <= u.v1 then u.v2 end, g.edital
    from unico u left join grupo_edital g on g.fonte = u.fonte and g.d1 = u.d1;

  select count(*) filter (where edital is not null) into v_com_edital from cef_res;

  if p_aplicar then
    with up as (
      update imoveis_leilao c set
        data_leilao    = r.d1,
        data_leilao_2  = coalesce(c.data_leilao_2, r.d2),
        valor_minimo   = coalesce(c.valor_minimo, r.v1),
        valor_minimo_2 = coalesce(c.valor_minimo_2, r.v2),
        link_edital    = case when r.edital is not null and (c.link_edital is null or c.link_edital !~* '/editais/E[AL]')
                              then r.edital else c.link_edital end
      from cef_res r
      where c.id = r.cef_id and c.data_leilao is null
      returning c.id
    ) select count(*) into v_gravados from up;
  end if;

  return jsonb_build_object(
    'aplicado', p_aplicar,
    'alvos_sem_data', v_alvos,
    'casados_por_numero', v_casados,
    'ambiguos_pulados', v_ambiguos,
    'com_edital_herdado', v_com_edital,
    'gravados', v_gravados,
    'por_leiloeiro', (select coalesce(jsonb_object_agg(fonte, q), '{}'::jsonb) from (select fonte, count(*) q from cef_res group by 1) x)
  );
end;
$$;

comment on function public.cef_casar_leiloeiro(boolean) is
  '#605: preenche data/valores/edital de leilão CEF a partir do lote do leiloeiro que cita o número do imóvel da Caixa. Seco por padrão.';

-- Quem chama: scripts/enriquecer-datas-cef.mjs, no início de cada execução (o projeto não tem pg_cron).
