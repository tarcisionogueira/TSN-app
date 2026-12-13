-- QUEM NÃO VEIO DA HOMIO FICA FORA DA FILA DE AVISOS E DO PÚBLICO "LEADS DA HOMIO" (13/12, bug bounty).
--
-- A regra do dono de 13/12 ("o cliente que não é Homio não deve ser direcionado à Homio, para não gerar um repasse
-- indevido") foi aplicada no código (veioDeForaDaHomio em api/_homio.js), mas três funções do banco ainda tratavam
-- todo homio_leads como lead da Homio. "Fora da Homio" = campanha `whatsapp` (conta pedida na conversa) ou
-- utm_medium ia / ctwa / fila (inscrição pela IA do WhatsApp, pelo anúncio que abre o WhatsApp ou pela fila).
--
-- 1) homio_leads_marcar_ativados: continua carimbando `ativado_em` de todo mundo (é o funil), mas só põe o aviso
--    `conta_ativada` na fila de quem veio da Homio. Antes punha em todos; o homio-reenvio-cron pulava esses leads
--    com `continue` sem limpar nada, e eles ficavam PARA SEMPRE dentro do `order=recebido_em.asc&limit=50` da fila:
--    a partir de ~50 ativações de fora da Homio, o reenvio dos leads legítimos mais novos parava de ser lido, e o
--    health-check acusava "aviso(s) à Homio pendente(s)" todo dia (homio_leads_resumo.aviso_homio_pendente).
-- 2) homio_leads_enfileirar_retroativo: mesmo filtro (só excluía campanha `whatsapp`).
-- 3) wa_publico tipo 'homio' ("Leads da Homio (página de lançamento)" no disparo em lote): excluía só campanha
--    `whatsapp`; inscritos ia/ctwa/fila entravam no público com o rótulo de página da Homio (forma nº 10).
-- 4) Limpeza única: tira da fila os avisos já empilhados em leads de fora da Homio (nunca seriam enviados).

create or replace function public.homio_leads_marcar_ativados()
returns setof uuid
language sql
set search_path to 'public'
as $function$
  update public.homio_leads h set
    ativado_em           = now(),
    homio_aviso_pendente = case
                             when h.campanha = 'whatsapp'
                               or coalesce(h.utm->>'utm_medium', '') in ('ia', 'ctwa', 'fila') then h.homio_aviso_pendente
                             when 'conta_ativada' = any(h.homio_aviso_pendente) then h.homio_aviso_pendente
                             else array_append(h.homio_aviso_pendente, 'conta_ativada') end,
    atualizado_em        = now()
  from public.perfis p
  where p.id = h.user_id
    and h.situacao = 'conta_criada'
    and h.ativado_em is null
    and p.senha_pendente = false
  returning h.id;
$function$;

create or replace function public.homio_leads_enfileirar_retroativo()
returns table(situacao text, enfileirados integer)
language sql
set search_path to 'public'
as $function$
  with alvo as (
    select h.id, h.situacao from public.homio_leads h
     where h.campanha <> 'whatsapp'
       and coalesce(h.utm->>'utm_medium', '') not in ('ia', 'ctwa', 'fila')
       and not (h.homio_avisado ? h.situacao)
       and not (h.situacao = any(h.homio_aviso_pendente))
       and (h.situacao = 'ja_tinha_conta'
            or (h.situacao = 'conta_criada' and h.ativado_em is null
                and (h.token_expira_em is null or h.token_expira_em > now())))
  ), mudou as (
    update public.homio_leads h set
      homio_aviso_pendente   = array_prepend(a.situacao, h.homio_aviso_pendente),
      homio_aviso_tentativas = 0,
      atualizado_em          = now()
    from alvo a where a.id = h.id
    returning h.situacao
  )
  select situacao, count(*)::int from mudou group by 1;
$function$;

create or replace function public.wa_publico(p_tipo text, p_campanha text default null::text)
returns table(telefone text, nome text, user_id uuid, origem text)
language sql stable security definer set search_path to 'public'
as $function$
  with equipe as (select public.wa_tel_norm(telefone) t from perfis where role in ('admin', 'analista', 'advogado', 'consultor')),
  base as (
    select public.wa_tel_norm(p.telefone) t, p.nome, p.id uid, 'cadastro:' || p.role orig, 1 prio
      from perfis p
     where p_tipo in ('base', 'pagantes') and p.ativo
       and p.role not in ('admin', 'analista', 'advogado', 'consultor')
       and (p_tipo = 'base' or p.role in ('top2', 'assessorado', 'clube'))
       and p.id::text not in (select e->>'id' from app_config, jsonb_array_elements(value::jsonb) e where key = 'contas_teste')
    union all
    select public.wa_tel_norm(h.telefone), h.nome, h.user_id, 'homio:' || h.campanha, 2
      from homio_leads h
     where p_tipo = 'homio' and h.campanha <> 'whatsapp'
       and coalesce(h.utm->>'utm_medium', '') not in ('ia', 'ctwa', 'fila')
       and (p_campanha is null or h.campanha = p_campanha)
    union all
    select c.telefone, c.nome, c.user_id, 'whatsapp', 3
      from wa_conversas c
     where p_tipo = 'whatsapp' and c.canal = 'oficial' and c.telefone ~ '^55\d{10,11}$'
  )
  select distinct on (b.t) b.t, nullif(trim(b.nome), ''), b.uid, b.orig
    from base b
   where b.t is not null
     and b.t not in (select t from equipe where t is not null)
     and not exists (select 1 from wa_conversas c where c.telefone = b.t and c.optout_em is not null)
   order by b.t, b.prio;
$function$;

-- 4) Limpeza única dos avisos que nunca seriam enviados (não apaga linha: só esvazia a fila desses leads).
update public.homio_leads
   set homio_aviso_pendente = '{}', atualizado_em = now()
 where cardinality(homio_aviso_pendente) > 0
   and (campanha = 'whatsapp' or coalesce(utm->>'utm_medium', '') in ('ia', 'ctwa', 'fila'));
