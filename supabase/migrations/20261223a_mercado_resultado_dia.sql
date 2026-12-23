-- ============================================================================
-- RESULTADOS DO MERCADO, DIA A DIA (23/12, pedido do dono)
--
-- "Quantos dos imóveis disponibilizados são arrematados, e por quanto": % arrematados e o
-- índice de disputa (arrematados a 70% / 50% / 40% da avaliação; FIPE nos veículos), para
-- imóveis e veículos, no contador do painel admin. "Apenas um número de norteamento."
--
-- De onde vem: o `apurar-resultado-leilao-cron` (a cada 3 h) já abre a página de cada lote
-- depois da data do leilão e grava `resultado_leilao` + `valor_lance_vencedor` (desde 20/09).
-- Os lotes com resultado nunca vão para o arquivo (ver 20261004_arquivo_lotes_inativos.sql),
-- então o passado está preservado e entra no preenchimento inicial.
--
-- O que NÃO havia: o NÚMERO DE LANCES. A Mega ("Lances N") e a Suporte Leilões ("Número de
-- Lances") mostram na página, o leitor lia e jogava fora. A partir de agora vai para
-- `qtd_lances`, nas rodadas do cron. Não dá para trazer o passado dessa coluna: a página do
-- lote encerrado já foi lida e a apuração não guarda o HTML. Fica nula onde a fonte não mostra
-- (a maioria) — o contador diz em quantos lotes há a contagem, nunca imprime média sobre zero.
--
-- O DIA de cada resultado é o do pregão que o decidiu: a 2ª praça quando ela já tinha
-- acontecido na hora da apuração, senão a 1ª; sem data, o dia da apuração.
-- `encerrados` = vendido + sem_lance. `indeterminado` e `cancelado` ficam de fora da taxa
-- (o primeiro é "não consegui ler", não é resposta; o segundo não chegou a ser oferecido).
-- Percentual sobre a avaliação só entre 5% e 300% dela (o mesmo filtro dos destaques da
-- revista): fora disso, em 22/12, só havia erro de captura.
-- ============================================================================

alter table public.imoveis_leilao add column if not exists qtd_lances integer;
alter table public.imoveis_leilao_arquivo add column if not exists qtd_lances integer;
alter table public.veiculos_leilao add column if not exists qtd_lances integer;
comment on column public.imoveis_leilao.qtd_lances is
  'Número de lances do pregão, lido na página do lote encerrado (Mega, Suporte Leilões). Nulo = a fonte não mostra. Desde 23/12.';
comment on column public.veiculos_leilao.qtd_lances is
  'Número de lances do pregão, lido na página do lote encerrado (Mega, Suporte Leilões). Nulo = a fonte não mostra. Desde 23/12.';

create table if not exists public.mercado_resultado_dia (
  dia date not null,
  classe text not null check (classe in ('imovel', 'veiculo')),
  modalidade text not null,
  encerrados integer not null default 0,
  vendidos integer not null default 0,
  com_valor integer not null default 0,         -- vendidos com lance e avaliação/FIPE comparáveis
  ate_40 integer not null default 0,            -- arrematados abaixo de 40% da avaliação/FIPE
  de_40_a_50 integer not null default 0,
  de_50_a_70 integer not null default 0,
  de_70_mais integer not null default 0,
  soma_pct numeric not null default 0,          -- para a média ponderada do período
  com_lances integer not null default 0,        -- lotes com o número de lances conhecido
  soma_lances integer not null default 0,
  atualizado_em timestamptz not null default now(),
  primary key (dia, classe, modalidade)
);
alter table public.mercado_resultado_dia enable row level security;
-- Leitura só de admin (mesmo desenho de marketing_metricas_dia): a função do painel roda como
-- quem chama (security invoker), então a RLS é a porta — nada de SECURITY DEFINER exposto a anônimo.
create policy mercado_resultado_dia_admin_select on public.mercado_resultado_dia for select to authenticated
  using (exists (select 1 from public.perfis pe where pe.id = (select auth.uid()) and pe.role = 'admin'));
comment on table public.mercado_resultado_dia is
  'Resultado dos leilões por dia do pregão (imóvel/veículo × modalidade). Preenchida por mercado_resultado_registrar (cron de apuração). Só servidor; o painel lê por mercado_resultados_resumo.';

create or replace function public.mercado_resultado_registrar(p_desde date default (now() at time zone 'America/Sao_Paulo')::date - 35)
 returns integer language plpgsql set search_path to 'public'
as $function$
declare n integer;
begin
  if current_user not in ('postgres', 'service_role') then raise exception 'somente servidor'; end if;
  -- `imoveis_leilao.data_leilao` é TEXTO (ISO com ou sem hora, conforme a fonte): só os 10
  -- primeiros caracteres no formato aaaa-mm-dd viram data; o resto cai na data da apuração.
  with im as (
    select i.modalidade, i.resultado_leilao r, i.valor_avaliacao a, i.valor_lance_vencedor l, i.qtd_lances q,
           coalesce(case when d2 <= ap then d2 end, case when d1 <= ap then d1 end, ap) dia
      from (select *, (data_leilao_2 at time zone 'America/Sao_Paulo')::date d2,
                   case when data_leilao ~ '^\d{4}-\d{2}-\d{2}' then left(data_leilao, 10)::date end d1,
                   (resultado_apurado_em at time zone 'America/Sao_Paulo')::date ap
              from (select modalidade, resultado_leilao, valor_avaliacao, valor_lance_vencedor, qtd_lances, data_leilao, data_leilao_2, resultado_apurado_em
              from imoveis_leilao where resultado_apurado_em >= p_desde and resultado_leilao in ('vendido', 'sem_lance')
            union all
            select modalidade, resultado_leilao, valor_avaliacao, valor_lance_vencedor, qtd_lances, data_leilao, data_leilao_2, resultado_apurado_em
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

-- Contador do painel admin. Taxa = vendidos ÷ encerrados; disputa = parte dos arrematados com
-- valor comparável que saiu a 70%+, 50–70%, 40–50% e abaixo de 40% da avaliação/FIPE.
-- SECURITY INVOKER: quem não é admin não lê a tabela (RLS) e recebe a recusa explícita abaixo,
-- nunca um contador zerado com cara de resposta.
create or replace function public.mercado_resultados_resumo(p_dias integer default 30)
 returns jsonb language plpgsql stable security invoker set search_path to 'public'
as $function$
declare desde date := (now() at time zone 'America/Sao_Paulo')::date - p_dias;
begin
  if current_user not in ('postgres', 'service_role')
     and not exists (select 1 from public.perfis where id = auth.uid() and role = 'admin') then
    raise exception 'apenas admin';
  end if;
  return jsonb_build_object(
    'dias', p_dias,
    'desde', desde,
    'registro_desde', (select min(dia) from mercado_resultado_dia),
    'atualizado_em', (select max(atualizado_em) from mercado_resultado_dia),
    'classes', (select jsonb_object_agg(classe, x) from (
      select classe, jsonb_build_object(
        'encerrados', sum(encerrados), 'vendidos', sum(vendidos), 'com_valor', sum(com_valor),
        'pct_vendidos', round(100.0 * sum(vendidos) / nullif(sum(encerrados), 0), 1),
        'pct_medio', round(100 * sum(soma_pct) / nullif(sum(com_valor), 0)),
        'de_70_mais', round(100.0 * sum(de_70_mais) / nullif(sum(com_valor), 0)),
        'de_50_a_70', round(100.0 * sum(de_50_a_70) / nullif(sum(com_valor), 0)),
        'de_40_a_50', round(100.0 * sum(de_40_a_50) / nullif(sum(com_valor), 0)),
        'ate_40', round(100.0 * sum(ate_40) / nullif(sum(com_valor), 0)),
        'com_lances', sum(com_lances),
        'lances_medio', round(sum(soma_lances)::numeric / nullif(sum(com_lances), 0), 1),
        'modalidades', (select jsonb_agg(jsonb_build_object('modalidade', modalidade, 'encerrados', e, 'vendidos', vd,
                          'pct_vendidos', round(100.0 * vd / nullif(e, 0), 1)) order by e desc)
                          from (select modalidade, sum(encerrados) e, sum(vendidos) vd from mercado_resultado_dia m2
                                 where m2.classe = m.classe and m2.dia >= desde group by modalidade) z)) x
        from mercado_resultado_dia m where dia >= desde group by classe) s));
end $function$;
