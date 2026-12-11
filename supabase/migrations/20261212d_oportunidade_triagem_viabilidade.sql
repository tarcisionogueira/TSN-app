-- Ajuste da fase 1 (12/12, dono): "só deve ir ao analista após ter os relatórios gerados; se não tiver viabilidade,
-- já não ocupa uma pessoa". A aprovação pelo WhatsApp passa por uma triagem automática dos relatórios do cliente
-- (desconto sobre o valor de mercado ≥ 30%, mesma régua de imoveis_leilao.viavel, e documental não vermelho).
-- Inviável: a aprovação fica registrada, SEM reunião e sem chamar o analista — e não pode acusar "aprovada sem reunião".
alter table public.oportunidades_selecionadas add column if not exists triagem_viabilidade jsonb;
comment on column public.oportunidades_selecionadas.triagem_viabilidade is
  'triagem automática dos relatórios na aprovação pelo WhatsApp: {viavel, desconto, risco, motivos, em}. viavel=false = não foi ao analista';

create or replace function public.oportunidades_paradas()
 returns table(tipo text, oportunidade_id uuid, cliente_id uuid, detalhe text, desde timestamp with time zone)
 language sql
 stable
 set search_path to 'public'
as $function$
  select 'aprovada_sem_reuniao', o.id, o.cliente_id, coalesce(o.retrato->'lote'->>'titulo', o.imovel_id::text), o.decidida_em
    from oportunidades_selecionadas o left join solicitacoes s on s.id = o.solicitacao_id
   where o.status = 'aprovada' and s.reuniao_em is null and o.decidida_em < now() - interval '2 days'
     and coalesce((o.triagem_viabilidade->>'viavel')::boolean, true)   -- inviável pela triagem: sem reunião de propósito
  union all
  select 'aviso_nao_saiu', o.id, o.cliente_id, coalesce(o.aviso_erro, o.aviso_status, 'sem registro do aviso'), o.selecionada_em
    from oportunidades_selecionadas o
   where o.status = 'selecionada' and coalesce(o.aviso_status, 'falhou') <> 'aceito' and o.selecionada_em < now() - interval '1 hour'
  union all
  select 'sem_resposta_ha_3_dias', o.id, o.cliente_id, coalesce(o.retrato->'lote'->>'titulo', o.imovel_id::text), o.selecionada_em
    from oportunidades_selecionadas o
   where o.status = 'selecionada' and o.selecionada_em < now() - interval '3 days'
  order by 5;
$function$;
