-- cliente_travou (05/12, tarde): recusa por falta de matrícula num lote cujo relatório de mercado o cliente RECEBEU
-- depois é caso fechado. A regra anterior só aceitava documentos_aguardando aberto até 10 min após a recusa, e o
-- caso de um assessorado em 02/12 (lote 7a2671c6) foi resolvido pela equipe 3 dias depois — relatório gerado, aviso enviado —
-- e seguia acusando "travado". O lote vem da última pageview /imovel/<id> até 10 min antes da recusa (o evento
-- analise_gerar não grava o imóvel). Resto idêntico a 20261205k.
create or replace function public.cliente_travou(p_dias integer default 7)
 returns table(motivo text, gravidade text, user_id uuid, nome text, role text, tentativas bigint, primeiro timestamp with time zone, ultimo timestamp with time zone, detalhe text)
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
#variable_conflict use_column
begin
  if auth.uid() is not null and not (public.is_admin() or public.is_equipe()) then
    raise exception 'acesso restrito a equipe' using errcode = '42501';
  end if;

  return query
  with janela as (
    select greatest(now() - make_interval(days => greatest(1, p_dias)), timestamptz '2026-08-29') as de,
           timestamptz '2026-08-29' as nasce_gerar,
           timestamptz '2026-09-10' as nasce_sessao
  ),
  recusado as (
    select e.user_id, count(*) qtd, min(e.criado_em) de, max(e.criado_em) ate,
           string_agg(distinct substring(e.detalhe from 'recusado: (.*)$'), '; ') motivos
      from eventos_atividade e, janela j
     where e.criado_em >= j.de and e.tipo = 'analise_gerar'
       and e.detalhe like 'recusado:%'
       and e.detalhe not like '%cota%' and e.detalhe not like '%plano%'
       -- 05/12: lote com vários imóveis é recusa POR DESENHO (o relatório avalia um imóvel por vez), com aviso e
       -- caminho para a equipe — não é travamento.
       and e.detalhe <> 'recusado: lote com varios imoveis'
       and e.user_id is not null
       -- 05/12: sem matrícula + documento chegou + cliente avisado = caso fechado, não travamento.
       and not (e.detalhe = 'recusado: lote sem matricula' and exists (
             select 1 from documentos_aguardando d
              where d.user_id = e.user_id
                and d.criado_em between e.criado_em - interval '2 minutes' and e.criado_em + interval '10 minutes'
                and d.pronto_em is not null and d.avisado_em is not null and d.aviso_erro is null))
       -- 05/12 (tarde): sem matrícula, mas o cliente recebeu depois o relatório daquele lote = caso fechado.
       and not (e.detalhe = 'recusado: lote sem matricula' and exists (
             select 1 from analises_mercado a
              where a.user_id = e.user_id and a.created_at > e.criado_em
                and a.imovel_id::text = (
                  select substring(p.alvo from '^/imovel/([0-9a-f-]{36})')
                    from eventos_atividade p
                   where p.user_id = e.user_id and p.tipo = 'pageview' and p.alvo like '/imovel/%'
                     and p.criado_em between e.criado_em - interval '10 minutes' and e.criado_em
                   order by p.criado_em desc limit 1)))
     group by 1
  ),
  sumiu as (
    select e.user_id, count(*) qtd, min(e.criado_em) de, max(e.criado_em) ate
      from eventos_atividade e, janela j
     where e.criado_em >= j.de and e.criado_em < now() - interval '30 minutes'
       and e.tipo = 'analise_gerar' and e.detalhe like 'iniciou%' and e.user_id is not null
       and not exists (
         select 1 from eventos_atividade f
          where f.user_id = e.user_id and f.tipo = 'analise_gerar'
            and (f.detalhe like 'concluiu%' or f.detalhe like 'falhou%' or f.detalhe like 'represado%')
            and f.criado_em between e.criado_em and e.criado_em + interval '30 minutes')
       and not exists (
         select 1 from analises_mercado a
          where a.user_id = e.user_id
            and a.created_at between e.criado_em - interval '2 minutes' and e.criado_em + interval '30 minutes')
     group by 1
  ),
  sessao as (
    select e.user_id, count(distinct e.criado_em) qtd, min(e.criado_em) de, max(e.criado_em) ate,
           string_agg(distinct e.alvo, ', ') alvos
      from eventos_atividade e, janela j
     where e.criado_em >= greatest(j.de, j.nasce_sessao)
       and e.tipo = 'sessao_expirada' and e.user_id is not null
     group by 1
  ),
  achados as (
    select 'clicou e a tela recusou'::text motivo, 'critico'::text gravidade, r.user_id,
           r.qtd, r.de, r.ate, coalesce(r.motivos,'(sem detalhe)') detalhe from recusado r
    union all
    select 'começou a gerar e sumiu', 'critico', s.user_id, s.qtd, s.de, s.ate,
           'nenhum desfecho no rastro e nenhuma linha em analises_mercado em 30 min' from sumiu s
    union all
    select 'sessão vencida repetida', case when x.qtd >= 3 then 'critico' else 'atencao' end,
           x.user_id, x.qtd, x.de, x.ate, coalesce(x.alvos,'') from sessao x
  )
  select a.motivo, a.gravidade, a.user_id,
         coalesce(p.nome,'(sem nome)') , coalesce(p.role,'(sem perfil)'),
         a.qtd, a.de, a.ate, a.detalhe
    from achados a left join perfis p on p.id = a.user_id
   where coalesce(p.role,'') <> 'admin'
  union all
  select '(sem cobertura)'::text, 'aviso'::text, null::uuid, '—'::text, '—'::text, 0::bigint,
         (select de from janela), (select nasce_gerar from janela),
         'a janela pedida começa antes de 29/08, quando o rastro `analise_gerar` passou a existir — o vazio antes dessa data não é ausência de casos'::text
   where (select now() - make_interval(days => greatest(1, p_dias)) < timestamptz '2026-08-29')
   order by 2, 6 desc;
end;
$function$;
