-- VIGIA DA MATRÍCULA PELO SELO (11/12). A 1ª versão de matricula_cobertura_queda (migração 20261212_matricula_pelo_
-- nome_e_arquivo) comparava fonte_metricas_hist.matricula com o melhor dia de 30 — e acusou 27 fontes. A maioria era
-- falso: aquela coluna mede `link_matricula` arquivo OU anexo tipo 'matricula' (fonte_cobertura), NÃO o selo que o
-- cliente vê, e em 24/11 (c2b01048) a família leilaopro parou de CHUTAR o edital como matrícula — LEFFA 95% → 19%,
-- PIETOSO 100 → 47, RENOVAR 100 → 72, todos em 27/11. A queda era a régua ficando honesta (forma nº 10).
-- Agora: coluna própria com o % do SELO (tem_matricula_doc) e comparação com os 7 dias anteriores.
-- A coluna `matricula` antiga fica como está (os pisos do BASELINE_FONTES do monitor leem ela).

alter table public.fonte_metricas_hist add column if not exists matricula_selo integer;

create or replace function public.snapshot_metricas_fontes()
returns integer language plpgsql security definer set search_path = public set statement_timeout = '60s' as $function$
declare n integer;
begin
  insert into public.fonte_metricas_hist as h
    (fonte, dia, ativos, foto, valor, area, data, matricula, edital, avaliacao, imovel_pct, ed_eq_matr, matr_eq_lote)
  select c.fonte, (now() at time zone 'utc')::date, c.ativos, c.foto, c.valor, c.area, c.data,
         c.matricula, c.edital, c.avaliacao, q.imovel_pct, q.ed_eq_matr, q.matr_eq_lote
  from public.fonte_cobertura() c
  left join public.fonte_qualidade() q on q.fonte = c.fonte
  on conflict (fonte, dia) do update set
    ativos=excluded.ativos, foto=excluded.foto, valor=excluded.valor, area=excluded.area,
    data=excluded.data, matricula=excluded.matricula, edital=excluded.edital,
    avaliacao=excluded.avaliacao, imovel_pct=excluded.imovel_pct,
    ed_eq_matr=excluded.ed_eq_matr, matr_eq_lote=excluded.matr_eq_lote;
  get diagnostics n = row_count;
  -- % de lotes ativos COM O SELO de matrícula (o que a tela e o relatório usam).
  update public.fonte_metricas_hist h set matricula_selo = s.pct
    from (select fonte, round(100.0 * count(*) filter (where tem_matricula_doc) / count(*))::int pct
            from public.imoveis_leilao where ativo group by fonte) s
   where h.fonte = s.fonte and h.dia = (now() at time zone 'utc')::date;
  return n;
end $function$;

-- matricula_selo_queda SUBSTITUI matricula_cobertura_queda (régua errada, ver acima; o DROP dela fica com o dono).
-- Leiloeiro que ENTREGAVA matrícula e parou: o selo de hoje contra o melhor dos 7 dias anteriores.
-- Queda de p_pontos+ com 10+ lotes = o site mudou o jeito de publicar ou o leitor quebrou (RENOVAR 23% → 13% em 11/12).
-- Sem um dia anterior medido pelo selo não há linha: a coluna nasceu em 11/12, então o vigia só passa a acusar a
-- partir de 12/12 (e compara com a janela inteira de 7 dias a partir de 18/12).
create or replace function public.matricula_selo_queda(p_pontos int default 10)
returns table(fonte text, ativos int, pct_hoje int, pct_melhor_7d int, dia_melhor date, queda int)
language sql stable set search_path = public as $$
  with ult as (
    select distinct on (h.fonte) h.fonte, h.dia, h.ativos, h.matricula_selo
      from fonte_metricas_hist h
     where h.dia > current_date - 3 and h.matricula_selo is not null
     order by h.fonte, h.dia desc
  ), melhor as (
    select distinct on (h.fonte) h.fonte, h.dia, h.matricula_selo
      from fonte_metricas_hist h join ult u using (fonte)
     where h.dia >= u.dia - 7 and h.dia < u.dia and h.ativos >= 10 and h.matricula_selo is not null
     order by h.fonte, h.matricula_selo desc, h.dia desc
  )
  select u.fonte, u.ativos, u.matricula_selo, m.matricula_selo, m.dia, m.matricula_selo - u.matricula_selo
    from ult u join melhor m using (fonte)
   where u.ativos >= 10 and m.matricula_selo - u.matricula_selo >= p_pontos
   order by m.matricula_selo - u.matricula_selo desc;
$$;

-- O último dia medido já entra com o selo, para o vigia ter base no dia seguinte.
update public.fonte_metricas_hist h set matricula_selo = s.pct
  from (select fonte, round(100.0 * count(*) filter (where tem_matricula_doc) / count(*))::int pct
          from public.imoveis_leilao where ativo group by fonte) s
 where h.fonte = s.fonte and h.dia = (select max(dia) from public.fonte_metricas_hist);  -- aplicado em 11/12 22h BRT (UTC já era 12/12)
