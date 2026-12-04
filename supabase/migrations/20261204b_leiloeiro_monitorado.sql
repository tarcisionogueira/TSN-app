-- 04/12 (dono): "quero os veículos e imóveis; esses 23 e os 7 deixe pronto para contabilizar a quantidade de leiloeiros".
-- Sites de leiloeiro da junta que NÃO coletamos mas que vale vigiar: só veículo (o dono quer veículos também), sem
-- leilão aberto agora, e "a conferir". Ficam MONITORADOS: revisita mensal pelo banco (pg_net, grátis) e entram na
-- contagem de leiloeiros da landing. Quando a revisita achar lote de imóvel/veículo, `achou_lote` marca para integrar.
create table if not exists public.leiloeiro_monitorado (
  dominio        text primary key,
  grupo          text not null check (grupo in ('veiculo','sem_leilao','a_conferir')),
  plataforma     text,
  ufs            text,
  leiloeiros     int,
  motivo         text,
  proxima_verificacao date not null default current_date,
  ultima_verificacao  timestamptz,
  ultimo_http    int,
  menciona_imovel int,
  menciona_veiculo int,
  links_lote     int,
  achou_lote     boolean not null default false,
  criado_em      timestamptz not null default now()
);
alter table public.leiloeiro_monitorado enable row level security; -- só o servidor

insert into public.leiloeiro_monitorado (dominio, grupo, plataforma, ufs, leiloeiros, motivo)
select nc.d,
       case when c ~* 'sem_imovel|veícul|máquina|sucata' then 'veiculo'
            when c ~* 'vazio|sem leilão|Nenhum' then 'sem_leilao' else 'a_conferir' end,
       nullif(pl, ''), nc.ufs, nc.qtd, left(c, 300)
  from (select lower(regexp_replace(btrim(dominio),'^www\.','')) d, count(*) qtd, string_agg(distinct uf, ',') ufs
          from public.leiloeiro_junta where situacao='ATIVO' and coletado_status='nao_coletado' and dominio is not null group by 1) nc
  left join lateral (select coalesce(tr.plataforma,'') pl, coalesce(tr.catalogo_ok,'') c from public.leiloeiro_triagem tr where tr.dominio = nc.d limit 1) t on true
 where not (coalesce(pl,'') in ('DNS_MORTO','SSL_INVALIDO','SEM_RESPOSTA') or coalesce(c,'') ~* 'fora|DNS_MORTO|SEM_RESPOSTA|estacionado|apostas|http=40|http=50')
   and not (coalesce(c,'') ~* 'nao_leilao|advocacia|imobili|OAB|sindicato|Junta Comercial|Linktree|paralegal|galeria|arte')
   and not (coalesce(pl,'') = 'BOMVALOR' or coalesce(c,'') ~* 'bomvalor')
   and not (coalesce(c,'') ~* 'com_imovel|pouco_imovel')
   and not (coalesce(c,'') ~* 'NÃO INTEGRAR|agregador|login')
on conflict (dominio) do nothing;

-- Revisita (2 passos, estado em bastidor.req, tarefa 'monitorado'): pedir dispara até p_max GETs vencidos; ler grava
-- o que voltou e agenda a próxima em 30 dias. Chamado pelo workflow .github/workflows/leiloeiros-monitorados.yml.
create or replace function public.leiloeiro_monitorado_pedir(p_max int default 30)
returns int language plpgsql security definer set search_path to 'public'
as $$
declare r record; n int := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' and current_user not in ('postgres','supabase_admin') then
    raise exception 'só o servidor';
  end if;
  for r in select dominio from leiloeiro_monitorado where proxima_verificacao <= current_date
            order by proxima_verificacao, dominio limit least(greatest(p_max,1), 60) loop
    insert into bastidor.req (req, tarefa, extra)
    values (net.http_get('https://' || r.dominio || '/', timeout_milliseconds := 25000), 'monitorado', r.dominio);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.leiloeiro_monitorado_ler()
returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare r record; lidos int := 0; achou int := 0;
  v_im int; v_ve int; v_ln int;
begin
  if coalesce(auth.role(), '') <> 'service_role' and current_user not in ('postgres','supabase_admin') then
    raise exception 'só o servidor';
  end if;
  for r in select b.req, b.extra dominio, h.status_code, h.content, h.timed_out, h.error_msg
             from bastidor.req b join net._http_response h on h.id = b.req
            where b.tarefa = 'monitorado' loop
    v_im := (select count(*) from regexp_matches(coalesce(r.content,''), '(?i)(apartamento|casa |terreno|im[oó]ve|sala comercial|galp[aã]o|fazenda|ch[aá]cara|lote urbano)', 'g'));
    v_ve := (select count(*) from regexp_matches(coalesce(r.content,''), '(?i)(ve[ií]culo|autom[oó]ve|caminh[aã]o|moto(cicleta)?|carro|placa)', 'g'));
    v_ln := (select count(*) from regexp_matches(coalesce(r.content,''), '(?i)href="[^"]*(lote|leilao/|/item/|/bem/)[^"]*"', 'g'));
    update leiloeiro_monitorado set
      ultima_verificacao = now(), ultimo_http = r.status_code,
      menciona_imovel = v_im, menciona_veiculo = v_ve, links_lote = v_ln,
      achou_lote = (v_ln > 0 and (v_im >= 3 or v_ve >= 3)),
      proxima_verificacao = current_date + 30
     where dominio = r.dominio;
    delete from bastidor.req where req = r.req and tarefa = 'monitorado';
    lidos := lidos + 1;
    if v_ln > 0 and (v_im >= 3 or v_ve >= 3) then achou := achou + 1; end if;
  end loop;
  return jsonb_build_object('lidos', lidos, 'com_lote', achou,
    'pendentes', (select count(*) from bastidor.req where tarefa = 'monitorado'));
end $$;

-- Contagem da landing: + leiloeiros cujo site está MONITORADO.
create or replace function public.landing_leiloeiros_oficiais()
 returns integer language sql stable security definer set search_path to 'public'
as $function$
  with brutos as (
    select distinct leiloeiro l, lower(substring(url_lote from '://(?:www\.)?([^/:]+)')) h from imoveis_leilao where ativo
    union
    select distinct leiloeiro, lower(substring(link_lote from '://(?:www\.)?([^/:]+)')) from veiculos_leilao where ativo),
  nomes as (select distinct public.sem_acento(lower(trim(regexp_replace(l, '\s*\(.*$', '')))) n
              from (select distinct l from brutos) x where coalesce(l, '') <> ''),
  hosts as (select distinct h from brutos where coalesce(h, '') <> '')
  select count(*)::int from leiloeiro_junta j
   where j.situacao = 'ATIVO'
     and (j.coletado_status in ('coletado', 'codigo_sem_lote', 'agregador')
          or public.sem_acento(lower(trim(regexp_replace(j.nome, '\s*\(.*$', '')))) in (select n from nomes)
          or lower(regexp_replace(j.dominio, '^www\.', '')) in (select h from hosts)
          or lower(regexp_replace(btrim(j.dominio), '^www\.', '')) in (select dominio from leiloeiro_monitorado));
$function$;
