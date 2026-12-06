-- 06/12: fontes_com_limpeza_pulada() chamava leilao_encerrado(modalidade, data_leilao, data_leilao_2, data_fim),
-- mas o 4o parametro dessa funcao e p_ref (a DATA DE REFERENCIA), nao data_fim. "Encerrado em relacao a data_fim"
-- e quase sempre falso: o invariante contava 0 encerrados e ficava mudo justamente se a limpeza parasse.
-- Troca para leilao_ja_encerrado(data_leilao, data_leilao_2, data_fim, modalidade) (a mesma regua da limpeza)
-- e desconta os lotes sem_lance, que desativar_leiloes_encerrados retem de proposito por 15 dias apos o leilao
-- (HAMMERLEIL 353, KLEILOES 354 em 06/12 — retencao, nao limpeza pulada). Medido antes: 0 fontes acusam hoje.
create or replace function public.fontes_com_limpeza_pulada(margem interval default '36:00:00'::interval, teto_pct numeric default 0.40)
 returns table(fonte text, total bigint, candidatos bigint, encerrados bigint, pct numeric, ultimo_scrape timestamp with time zone)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with ult as (
    select i.fonte, max(i.atualizado_em) as ultimo, count(*) as total
      from public.imoveis_leilao i
     where i.ativo and i.fonte is not null
       and i.fonte not in ('CEF','SUPORTE','atribuido_manual')
     group by i.fonte
      having max(i.atualizado_em) > now() - interval '10 days'
  ),
  m as (
    select u.fonte, u.total, u.ultimo,
           (select count(*) from public.imoveis_leilao x
             where x.ativo and x.fonte = u.fonte and x.atualizado_em < u.ultimo - margem) as cand,
           (select count(*) from public.imoveis_leilao x
             where x.ativo and x.fonte = u.fonte and x.atualizado_em < u.ultimo - margem
               and coalesce(x.resultado_leilao, '') <> 'sem_lance'
               and public.leilao_ja_encerrado(x.data_leilao, x.data_leilao_2, x.data_fim, x.modalidade)) as enc,
           (select s.status from public.fonte_saude s
             where s.fonte = u.fonte order by s.executado_em desc limit 1) as status_atual
      from ult u
  )
  select m.fonte, m.total, m.cand, m.enc,
         round(m.cand::numeric / nullif(m.total,0), 3), m.ultimo
    from m
    left join public.fonte_baseline_aprendida() b on b.fonte = m.fonte
   where (not coalesce(b.tem_baseline, false)
          or coalesce((select s.total from public.fonte_saude s
                        where s.fonte = m.fonte and s.status = 'ok'
                        order by s.executado_em desc limit 1), 0) < coalesce(b.ativos_piso, 0))
     and coalesce(m.status_atual, '') <> 'sem_cota'
     and m.enc > 0
   order by 4 desc, 3 desc;
$function$;
