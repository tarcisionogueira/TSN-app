-- homio_leads_resumo: mesma saída de antes + `por_campanha` (09/12).
--
-- O health-check imprimia "92 inscrição(ões) em 72 h … 0 ativada(s)" e a abertura de sessão leu isso
-- como lançamento quebrado. 92 eram da campanha `retroativo-2026` (contatos antigos que a Homio
-- repassa 30 por dia e recebem "Você ganhou uma conta"), que ativam muito menos que um inscrito do
-- lançamento. Os totais continuam aqui (nada que os lê muda); a quebra por campanha é o que o alarme
-- passa a imprimir.
create or replace function public.homio_leads_resumo(p_horas integer default 72)
returns jsonb
language sql
stable
set search_path to 'public'
as $$
  with j as (
    select * from public.homio_leads
     where recebido_em > now() - make_interval(hours => p_horas)
  ),
  por as (
    select coalesce(campanha, '(sem campanha)') campanha,
           jsonb_build_object(
             'recebidos',             count(*),
             'contas_criadas',        count(*) filter (where situacao = 'conta_criada'),
             'ja_tinham_conta',       count(*) filter (where situacao = 'ja_tinha_conta'),
             'erros',                 count(*) filter (where situacao = 'erro'),
             'ativadas',              count(*) filter (where ativado_em is not null),
             'sem_email_ativacao_1h', count(*) filter (where situacao = 'conta_criada' and email_ativacao_em is null
                                                       and recebido_em < now() - interval '1 hour')
           ) r
      from j group by 1
  )
  select jsonb_build_object(
    'recebidos',            (select count(*) from j),
    'contas_criadas',       (select count(*) from j where situacao = 'conta_criada'),
    'ja_tinham_conta',      (select count(*) from j where situacao = 'ja_tinha_conta'),
    'erros',                (select count(*) from j where situacao = 'erro'),
    'ativadas',             (select count(*) from j where ativado_em is not null),
    'sem_email_ativacao_1h', (select count(*) from j where situacao = 'conta_criada' and email_ativacao_em is null
                                                 and recebido_em < now() - interval '1 hour'),
    'aviso_homio_pendente', (select count(*) from j where cardinality(homio_aviso_pendente) > 0),
    'ultimo_erro',          (select erro from j where situacao = 'erro' order by recebido_em desc limit 1),
    'por_campanha',         coalesce((select jsonb_object_agg(campanha, r) from por), '{}'::jsonb)
  );
$$;
