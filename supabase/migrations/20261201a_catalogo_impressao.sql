-- #501 (01/12): IMPRESSÃO DIGITAL DO CATÁLOGO — alerta quando a estrutura da página de um leiloeiro muda, ANTES de a
-- fonte zerar. Hoje o monitor só percebe depois: o scraper roda, enumera 0 e a fonte cai abaixo do piso aprendido —
-- e entre a troca de layout e o alarme passam dias de acervo congelado.
--
-- 1×/dia o /api/catalogo-impressao-cron (região gru1, fetch simples, custo zero) abre a home de cada site que tem
-- 5+ lotes ativos (270 hosts = 99% do acervo em 01/12) e grava:
--   esqueleto = as 40 classes CSS mais frequentes (ocorrem 3+ vezes, sem número, sem hash de CSS-in-JS);
--   links     = quantos links da página apontam para o caminho de lote que o acervo usa ("/lote/…", "/eventos/…").
-- Medido em seco em 01/12: duas rodadas seguidas, 260 de 260 hosts com o MESMO esqueleto e os mesmos links — ruído zero.
--
-- A comparação (catalogo_mudanca_pendente) exige CONFIRMAÇÃO: as duas últimas medições concordam entre si e ambas
-- divergem de uma medição dos 7 dias anteriores. Um dia de página de desafio ("Um momento, por favor" com 200) não
-- alarma; layout novo de verdade alarma por 7 dias, ou até ser explicado em catalogo_impressao_explicada.

create table if not exists public.catalogo_impressao (
  host       text not null,
  dia        date not null default (now() at time zone 'utc')::date,
  medido_em  timestamptz not null default now(),
  fontes     text,
  prefixo    text,          -- 1º trecho do caminho dos lotes no acervo ("lote", "eventos", "imovel"…)
  status     int,           -- HTTP; 0 = não respondeu (ver erro)
  bytes      int,
  links      int,
  esqueleto  text[],
  hash       text,          -- sha1 curto do esqueleto (igualdade rápida)
  erro       text,
  primary key (host, dia)
);
alter table public.catalogo_impressao enable row level security;   -- só o servidor (service key) lê e grava

-- Mudança investigada e aceita (layout novo já tratado no scraper): sai do alerta enquanto o hash atual for este.
create table if not exists public.catalogo_impressao_explicada (
  host         text primary key,
  hash         text not null,
  explicacao   text not null,
  explicado_em timestamptz not null default now()
);
alter table public.catalogo_impressao_explicada enable row level security;

-- Os hosts a medir, com o prefixo de lote aprendido do próprio acervo (sem hardcode: leiloeiro novo entra sozinho).
create or replace function public.catalogo_hosts_monitorados(p_min int default 5)
 returns table(host text, host_cru text, fontes text, prefixo text, lotes int)
 language sql stable
 set search_path to 'public'
as $$
  with u as (
    select fonte,
           lower(substring(url_lote from '^https?://(?:www\.)?([^/:?#]+)')) as host,
           substring(url_lote from '^https?://([^/:?#]+)') as host_cru,
           lower(substring(url_lote from '^https?://[^/]+/([^/?#]+)')) as seg
      from imoveis_leilao
     where ativo and url_lote ~ '^https?://'
  ), pref as (
    select host, seg, count(*) n, row_number() over (partition by host order by count(*) desc, seg) rn
      from u where seg is not null and seg !~ '^\d+$' group by host, seg
  )
  select u.host, min(u.host_cru), string_agg(distinct u.fonte, ','), max(p.seg), count(*)::int
    from u left join pref p on p.host = u.host and p.rn = 1
   where u.host is not null
   group by u.host
  having count(*) >= p_min
   order by count(*) desc;
$$;
revoke all on function public.catalogo_hosts_monitorados(int) from public, anon, authenticated;

create or replace function public.catalogo_jaccard(a text[], b text[])
 returns numeric language sql immutable
as $$
  select case when coalesce(cardinality(a), 0) + coalesce(cardinality(b), 0) = 0 then 1
    else round((select count(*) from (select unnest(a) intersect select unnest(b)) i)::numeric
             / nullif((select count(*) from (select unnest(a) union select unnest(b)) u), 0), 3) end;
$$;

-- O ALERTA. Só compara medições com HTTP 200 (acesso negado é assunto do monitor de acesso, não de estrutura).
--   layout_trocou  — esqueleto (≥ 10 classes) com semelhança < 0,5 a uma medição dos 7 dias anteriores, confirmada em 2 dias;
--   links_sumiram  — a home listava 3+ links de lote nos 7 dias anteriores e as 2 últimas medições têm 0.
-- `sem_medicao` (linha única) = o cron não gravou nada em 36 h: "não consegui verificar" não é "íntegro".
create or replace function public.catalogo_mudanca_pendente()
 returns table(host text, fontes text, tipo text, detalhe text)
 language plpgsql stable
 set search_path to 'public'
as $$
declare ult timestamptz;
begin
  select max(medido_em) into ult from catalogo_impressao;
  if ult is null or ult < now() - interval '36 hours' then
    host := '(todos)'; tipo := 'sem_medicao';
    detalhe := 'impressão do catálogo sem medição desde ' || coalesce(to_char(ult at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI'), 'nunca')
               || ' — /api/catalogo-impressao-cron parou?';
    return next; return;
  end if;
  return query
  with ok as (
    select c.*, row_number() over (partition by c.host order by c.dia desc) rn
      from catalogo_impressao c where c.status = 200 and c.dia >= current_date - 10
  ), r1 as (select * from ok where rn = 1 and medido_em > now() - interval '36 hours'),
     r2 as (select * from ok where rn = 2),
     ant as (select * from ok where rn > 2 and dia >= current_date - 9)
  select r1.host, r1.fontes, 'layout_trocou'::text,
         format('estrutura da home mudou: semelhança %s com %s (esqueleto %s→%s classes; links de lote %s→%s). Conferir o parser antes de a fonte zerar.',
                catalogo_jaccard(r1.esqueleto, a.esqueleto), to_char(a.dia, 'DD/MM'), cardinality(a.esqueleto), cardinality(r1.esqueleto), a.links, r1.links)
    from r1 join r2 on r2.host = r1.host
    cross join lateral (select * from ant where ant.host = r1.host and cardinality(ant.esqueleto) >= 10
                          and catalogo_jaccard(r1.esqueleto, ant.esqueleto) < 0.5 order by ant.dia desc limit 1) a
   where catalogo_jaccard(r1.esqueleto, r2.esqueleto) >= 0.8
     and catalogo_jaccard(r2.esqueleto, a.esqueleto) < 0.5
     and not exists (select 1 from catalogo_impressao_explicada e where e.host = r1.host and e.hash = r1.hash)
  union all
  select r1.host, r1.fontes, 'links_sumiram'::text,
         format('a home listava %s links de lote em /%s/ (%s) e agora lista 0 há 2 medições — caminho do lote mudou ou o catálogo saiu da home.',
                a.links, r1.prefixo, to_char(a.dia, 'DD/MM'))
    from r1 join r2 on r2.host = r1.host
    cross join lateral (select * from ant where ant.host = r1.host and ant.links >= 3 order by ant.dia desc limit 1) a
   where r1.links = 0 and r2.links = 0
     and not exists (select 1 from catalogo_impressao_explicada e where e.host = r1.host and e.hash = r1.hash);
end $$;
revoke all on function public.catalogo_mudanca_pendente() from public, anon, authenticated;
