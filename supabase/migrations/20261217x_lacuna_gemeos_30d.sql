-- fonte_captacao_lacuna: gêmeos contam por 30 dias (o coletor não os regrava a cada rodada).
CREATE OR REPLACE FUNCTION public.fonte_captacao_lacuna(p_min integer DEFAULT 20, p_pct numeric DEFAULT 85)
 RETURNS TABLE(fonte text, no_site integer, no_acervo bigint, faltam bigint, pct numeric, medido_em timestamp with time zone, status text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with ult as (
    select distinct on (s.fonte) s.fonte, coalesce(s.candidatos, s.enumerados) as enumerados, s.fora_do_acervo, s.executado_em, s.status
      from fonte_saude s
     where s.enumerados is not null and s.status <> 'sem_cota' and s.executado_em > now() - interval '10 days'
     order by s.fonte, s.executado_em desc),
  im as (select i.fonte, count(*) n from imoveis_leilao i
          where i.ativo
             or (i.atualizado_em > now() - interval '10 days'
                 and i.suprimido_motivo in ('praca_vencida', 'duplicata_comprei', 'vaga_garagem', 'fracao_ideal', 'nao_imovel'))
             -- 17/12: gêmeo é suprimido pelo banco e o coletor NÃO o regrava a cada rodada — com 10 dias, 152 dos 197
             -- gêmeos da Comprei na LEILOESARAUJO saíam da conta e viravam "faltam 158" (forma nº 10).
             or (i.atualizado_em > now() - interval '30 days' and i.suprimido_motivo like 'gemeo%')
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
