-- 11/12 (dono): conta criada pela IA do WhatsApp (botão do site / contato direto) usa a mesma porta de cadastro da
-- Homio, gravada em homio_leads com campanha = 'whatsapp'. Ela é do DONO, não do funil da Homio/Romualdo: fica fora
-- do público "Leads da Homio" dos disparos e da fila de avisos à Homio.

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
     where p_tipo = 'homio' and h.campanha <> 'whatsapp' and (p_campanha is null or h.campanha = p_campanha)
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

create or replace function public.homio_leads_enfileirar_retroativo()
returns table(situacao text, enfileirados integer)
language sql set search_path to 'public'
as $function$
  with alvo as (
    select h.id, h.situacao from public.homio_leads h
     where h.campanha <> 'whatsapp'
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
