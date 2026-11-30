-- #410 (30/11): fonte_captacao_lacuna() media a recusa de VEÍCULO do lado errado (forma nº 10).
--
-- O coletor de veículos grava a recusa por regra em coleta_lote_recusado com a fonte-BASE ('SAVOY') e o motivo
-- prefixado 'veiculo:' ("só para empresa credenciada", "não é veículo inteiro"). A função:
--   * do lado do veículo (SAVOY_VEICULOS) não somava recusa nenhuma → 2.911 recusas legítimas viravam
--     "1% captado, faltam 2.896";
--   * do lado do imóvel (SAVOY) somava TODAS as recusas da fonte-base, inclusive as de veículo → inflava o acervo
--     de imóvel e podia esconder lacuna real.
-- Agora: imóvel conta só recusa sem o prefixo 'veiculo:'; veículo conta só a com o prefixo, pela fonte-base.
create or replace function public.fonte_captacao_lacuna(p_min integer default 20, p_pct numeric default 85)
 returns table(fonte text, no_site integer, no_acervo bigint, faltam bigint, pct numeric, medido_em timestamp with time zone, status text)
 language sql
 stable
 set search_path to 'public'
as $function$
  with ult as (
    select distinct on (s.fonte) s.fonte, coalesce(s.candidatos, s.enumerados) as enumerados, s.fora_do_acervo, s.executado_em, s.status
      from fonte_saude s
     where s.enumerados is not null and s.status <> 'sem_cota' and s.executado_em > now() - interval '10 days'
     order by s.fonte, s.executado_em desc),
  im as (select i.fonte, count(*) n from imoveis_leilao i
          where i.ativo
             or (i.atualizado_em > now() - interval '10 days'
                 and (i.suprimido_motivo in ('praca_vencida', 'duplicata_comprei', 'vaga_garagem', 'fracao_ideal', 'nao_imovel')
                      or i.suprimido_motivo like 'gemeo%'))
          group by 1),
  ve as (select v.fonte, count(*) n from veiculos_leilao v where v.ativo or v.suprimido_motivo is not null group by 1),
  rc as (select r.fonte, count(*) n from coleta_lote_recusado r
          where r.motivo not like 'descartado: valor%' and r.motivo not like 'veiculo:%' group by 1),
  rv as (select r.fonte, count(*) n from coleta_lote_recusado r where r.motivo like 'veiculo:%' group by 1),
  acv as (
    select u.fonte, u.enumerados, u.executado_em, u.status,
           case when u.fora_do_acervo is not null then greatest(u.enumerados - u.fora_do_acervo, 0)
                when u.fonte like '%\_VEICULOS' then coalesce(ve.n, 0) + coalesce(rv.n, 0)
                else coalesce(im.n, 0) + coalesce(rc.n, 0)
           end as n
      from ult u
      left join im on im.fonte = u.fonte
      left join ve on ve.fonte = replace(u.fonte, '_VEICULOS', '')
      left join rv on rv.fonte = replace(u.fonte, '_VEICULOS', '')
      left join rc on rc.fonte = u.fonte)
  select a.fonte, a.enumerados, least(a.n, a.enumerados)::bigint as no_acervo,
         greatest(a.enumerados - a.n, 0)::bigint as faltam,
         round(100.0 * least(a.n, a.enumerados) / nullif(a.enumerados, 0)) as pct,
         a.executado_em, a.status
    from acv a
   where a.enumerados >= p_min
     and a.status <> 'vazio'
     and a.n < a.enumerados * p_pct / 100.0
   order by 4 desc;
$function$;
