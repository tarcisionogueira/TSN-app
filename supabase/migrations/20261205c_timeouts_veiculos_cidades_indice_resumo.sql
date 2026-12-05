-- Timeouts de leitura (05/12): consultas que rodam em ms com o cache quente e passam de 8 s frias.
-- O banco tem 1,9 GB e 256 MB de shared_buffers; os crons de captura expulsam o cache e o usuário paga o disco.
-- Remédio: a leitura quente das telas não pode depender de varrer tabela larga.

-- 1) /veiculos (público) · veiculos_cidades: contava 4.770 veículos varrendo veiculos_leilao (97 MB de heap, linhas
--    largas com fotos/opcionais): 13 ms quente, 2,6 s frio (5.836 blocos do disco). Índice parcial e cobridor =
--    index-only scan num índice de poucas centenas de KB, com o mesmo filtro da view veiculos_vitrine.
create index if not exists veiculos_leilao_vitrine_cidade_idx
  on public.veiculos_leilao (estado, cidade)
  where ativo and status_patio = 'confirmado' and cidade is not null and estado is not null;

-- 2) /admin · indice_cobertura_resumo: número global sem parâmetro, recalculado a cada abertura do Admin cruzando
--    todo o acervo ativo com cidade_indicadores (0,8 s quente / 136 MB lidos; >7 s frio — 10 timeouts em 04/12).
--    Agora guarda o resultado por 6 h. O cálculo original fica intacto em indice_cobertura_resumo_calcular().
create table if not exists public.cache_resumo (
  chave text primary key,
  valor jsonb not null,
  calculado_em timestamptz not null default now()
);
alter table public.cache_resumo enable row level security;  -- só servidor/definer: sem política de propósito
comment on table public.cache_resumo is 'Resultado de agregados globais caros (TTL decidido pela função que lê). Sem PII.';

-- INVOKER de propósito: chamada pelo wrapper (definer) roda com os privilégios dele; chamada direta roda com os do
-- chamador e a RLS dele — nada de função definer nova exposta (auditoria_seguranca · rpc_definer_anon).
create or replace function public.indice_cobertura_resumo_calcular()
 returns jsonb
 language sql
 stable security invoker
 set search_path to 'public', 'pg_catalog'
as $function$
  with rec as (
    select distinct cidade_norm, uf,
           nullif(lower(regexp_replace(translate(coalesce(bairro_norm,''),
             'áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ','aaaaeeiooouucAAAAEEIOOOUUC'),'[^a-zA-Z0-9]','','g')),'') bairro,
           nullif(geo_grid,'') grid
      from public.cidade_indicadores where nivel in ('bairro','grid')),
  im as (
    select i.cidade_norm, upper(i.estado) uf,
           lower(regexp_replace(translate(coalesce(i.bairro,''),
             'áàâãéêíóôõúüçÁÀÂÃÉÊÍÓÔÕÚÜÇ','aaaaeeiooouucAAAAEEIOOOUUC'),'[^a-zA-Z0-9]','','g')) bairro_n,
           to_char(round(i.latitude::numeric,2),'FM999990.00')||','||
           to_char(round(i.longitude::numeric,2),'FM999990.00') grid
      from public.imoveis_leilao i
     where i.ativo and i.latitude is not null and coalesce(i.cidade_norm,'') <> ''),
  cidades_idx as (select distinct cidade_norm, uf from rec),
  acervo as (
    select count(*) imoveis,
           count(*) filter (where exists (select 1 from rec r
             where r.cidade_norm=im.cidade_norm and r.uf=im.uf
               and (r.grid=im.grid or (r.bairro is not null and r.bairro=im.bairro_n)))) cobertos
      from im
     where exists (select 1 from cidades_idx c where c.cidade_norm=im.cidade_norm and c.uf=im.uf)),
  terr as (
    select coalesce(sum(g.grids) * 1.21, 0) km2_mapeado,
           coalesce(sum(cs.area_km2), 0)            km2_municipios,
           coalesce(sum(cs.area_urbanizada_km2), 0) km2_urbanizada
      from (select cidade_norm, uf, count(distinct geo_grid) grids
              from public.cidade_indicadores
             where nivel='grid' and coalesce(geo_grid,'') <> '' group by 1,2) g
      left join public.cidade_socio cs on cs.nivel='cidade' and cs.uf = g.uf
        and replace(replace(cs.cidade_norm,' ',''),'-','') = replace(replace(g.cidade_norm,' ',''),'-',''))
  select jsonb_build_object(
    'cidades_com_indice', (select count(*) from cidades_idx),
    'acervo_total',       (select imoveis from acervo),
    'acervo_coberto',     (select cobertos from acervo),
    'pct_acervo',         (select round(100.0*cobertos/nullif(imoveis,0),1) from acervo),
    'km2_mapeado',        (select round(km2_mapeado,1) from terr),
    'km2_urbanizada',     (select round(km2_urbanizada,0) from terr),
    'km2_municipios',     (select round(km2_municipios,0) from terr),
    -- a leitura ASSERTIVA
    'pct_urbanizada',     (select round(100.0*km2_mapeado/nullif(km2_urbanizada,0),1) from terr),
    -- o piso conservador, mantido para expor o quanto do município é rural
    'pct_municipio',      (select round(100.0*km2_mapeado/nullif(km2_municipios,0),2) from terr));
$function$;

-- Mesma assinatura e mesmo retorno (a tela não muda). Volátil porque grava o cache; o supabase.rpc chama por POST.
-- 'calculado_em' entra no JSON para a tela poder dizer de quando é o número.
create or replace function public.indice_cobertura_resumo()
 returns jsonb
 language plpgsql
 volatile security definer
 set search_path to 'public', 'pg_catalog'
as $function$
declare v jsonb; em timestamptz;
begin
  select valor, calculado_em into v, em from public.cache_resumo where chave = 'indice_cobertura_resumo';
  if v is not null and em > now() - interval '6 hours' then
    return v || jsonb_build_object('calculado_em', em);
  end if;
  v := public.indice_cobertura_resumo_calcular();
  insert into public.cache_resumo (chave, valor, calculado_em) values ('indice_cobertura_resumo', v, now())
    on conflict (chave) do update set valor = excluded.valor, calculado_em = excluded.calculado_em;
  return v || jsonb_build_object('calculado_em', now());
end;
$function$;
