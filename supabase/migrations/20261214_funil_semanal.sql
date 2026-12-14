-- #583 (14/12): relatório semanal cruzado (segunda-feira). UMA leitura, no servidor, para não cruzar tabelas truncadas
-- cada uma por conta própria (forma nº 9). Semana = segunda a domingo no horário de Brasília. Tudo é "o que aconteceu
-- NA semana", atribuído à campanha do lead (utm_campaign da Homio, que é o nome da campanha no Meta):
--   gasto/cliques  → marketing_metricas_dia (Meta e Google, por campanha)
--   leads          → homio_leads recebidos na semana (menos a importação 'retroativo-2026')
--   ativações      → homio_leads com ativado_em na semana (definiu a senha pelo link)
--   conversas WA   → wa_conversas criadas na semana vindas de anúncio (origem com ctwa_clid) → campanha [WhatsApp] de maior gasto
--   vendas         → compras_produtos pagas (valor > 0) na semana; campanha = último lead Homio do comprador antes da compra,
--                    senão a utm_campaign gravada na compra, senão '(sem origem)'.
create or replace function public.funil_semanal(p_inicio date default null)
returns jsonb
language sql
stable security invoker
set search_path to 'public'
as $$
  with sem as (
    select coalesce(p_inicio, (date_trunc('week', (now() at time zone 'America/Sao_Paulo')) - interval '7 days')::date) as ini
  ), j as (
    select ini, ini + 7 as fim,
           (ini::timestamp at time zone 'America/Sao_Paulo') as t0,
           ((ini + 7)::timestamp at time zone 'America/Sao_Paulo') as t1
      from sem
  ), gasto as (
    select m.campanha, sum(m.gasto) gasto, sum(m.cliques) cliques, string_agg(distinct m.canal, ', ') canal
      from marketing_metricas_dia m, j where m.data >= j.ini and m.data < j.fim group by 1
  ), camp_wa as (
    select coalesce((select campanha from gasto where campanha ilike '[WhatsApp]%' order by gasto desc limit 1), '(WhatsApp anúncio)') c
  ), lead_camp as (
    select h.*,
           case when coalesce(h.utm->>'utm_source','') = 'whatsapp_anuncio' then (select c from camp_wa)
                else coalesce(nullif(h.utm->>'utm_campaign',''), '(sem campanha)') end as camp,
           coalesce(nullif(h.utm->>'utm_content',''), '(sem criativo)') as criativo
      from homio_leads h where coalesce(h.campanha,'') <> 'retroativo-2026'
  ), leads as (
    select camp, count(*) n from lead_camp, j where recebido_em >= j.t0 and recebido_em < j.t1 group by 1
  ), ativ as (
    select camp, count(*) n from lead_camp, j where ativado_em >= j.t0 and ativado_em < j.t1 group by 1
  ), wa as (
    select (select c from camp_wa) camp, count(*) n from wa_conversas w, j
     where w.criado_em >= j.t0 and w.criado_em < j.t1 and w.origem::text like '%ctwa_clid%'
  ), venda_base as (
    select cp.id, cp.valor, coalesce(cp.pago_em, cp.criado_em) em,
           coalesce((select l.camp from lead_camp l where l.user_id = cp.user_id and l.recebido_em <= coalesce(cp.pago_em, cp.criado_em)
                      order by l.recebido_em desc limit 1),
                    nullif(cp.atribuicao->>'utm_campaign',''), '(sem origem)') camp,
           (select l.criativo from lead_camp l where l.user_id = cp.user_id and l.recebido_em <= coalesce(cp.pago_em, cp.criado_em)
             order by l.recebido_em desc limit 1) criativo
      from compras_produtos cp, j
     where cp.valor > 0 and cp.status not in ('pendente','cancelado','estornado','recusado','expirado')
       and coalesce(cp.pago_em, cp.criado_em) >= j.t0 and coalesce(cp.pago_em, cp.criado_em) < j.t1
  ), vendas as (
    select camp, count(*) n, sum(valor) receita from venda_base group by 1
  ), chaves as (
    select campanha camp from gasto union select camp from leads union select camp from ativ union select camp from vendas
    union select camp from wa where n > 0
  ), linhas as (
    select k.camp, g.canal, coalesce(g.gasto,0) gasto, coalesce(g.cliques,0) cliques, coalesce(l.n,0) leads,
           coalesce(w.n,0) conversas_wa, coalesce(a.n,0) ativacoes, coalesce(v.n,0) vendas, coalesce(v.receita,0) receita
      from chaves k left join gasto g on g.campanha = k.camp left join leads l on l.camp = k.camp
      left join ativ a on a.camp = k.camp left join vendas v on v.camp = k.camp left join wa w on w.camp = k.camp
  ), criativos as (
    select criativo, count(*) filter (where recebido_em >= j.t0 and recebido_em < j.t1) leads,
           count(*) filter (where ativado_em >= j.t0 and ativado_em < j.t1) ativacoes
      from lead_camp, j group by 1
  )
  select jsonb_build_object(
    'inicio', (select ini from j), 'fim', (select fim - 1 from j),
    'campanhas', coalesce((select jsonb_agg(to_jsonb(x) order by x.gasto desc, x.leads desc) from linhas x), '[]'::jsonb),
    'criativos', coalesce((select jsonb_agg(c order by c.leads desc) from (
        select c.criativo, c.leads, c.ativacoes, (select count(*) from venda_base v where v.criativo = c.criativo) vendas
          from criativos c where c.leads > 0 or c.ativacoes > 0 order by c.leads desc limit 12) c), '[]'::jsonb),
    'totais', (select jsonb_build_object('gasto', sum(gasto), 'cliques', sum(cliques), 'leads', sum(leads), 'conversas_wa', sum(conversas_wa),
                                         'ativacoes', sum(ativacoes), 'vendas', sum(vendas), 'receita', sum(receita)) from linhas)
  );
$$;
-- SECURITY INVOKER de propósito: quem lê é o cron (service_role). Chamada de fora esbarra na RLS das tabelas
-- (homio_leads, compras_produtos, wa_conversas sem política para anon), sem precisar de REVOKE.
