-- 29/12 (dono): "pode convidar toda a base para participar via email". Entram os pagantes; ficam de fora a equipe, quem
-- descadastrou, e-mail suprimido, conta de teste, quem já assistiu à palestra e quem já se inscreveu neste lançamento.
create or replace function public.campanha_publico_quente_frio(p_tipo text)
 returns table(user_id uuid, email text, nome text, pontos integer)
 language sql stable security definer set search_path to 'public'
as $function$
  with base as (
    select p.id, lower(u.email) email, p.nome, u.last_sign_in_at, p.created_at
      from perfis p join auth.users u on u.id = p.id
     where p.ativo and p.role in ('explorador','top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual') and u.email is not null
       and p.id::text not in (select e->>'id' from app_config, jsonb_array_elements(value::jsonb) e where key = 'contas_teste')
       and not exists (select 1 from emails_supressao s where s.suprimido and lower(s.destinatario) = lower(u.email))
       and not exists (select 1 from alertas_email a where a.user_id = p.id and a.ativo = false)
       and not exists (select 1 from emails_fila f where f.user_id = p.id and f.tipo = p_tipo)
       and not exists (select 1 from emails_log l where l.user_id = p.id and l.tipo = p_tipo)
       and not exists (select 1 from homio_leads h where lower(h.email) = lower(u.email) and h.campanha = replace(p_tipo, 'convite_', ''))
       and not exists (select 1 from wa_conversas w where w.palestra_assistiu_em is not null
                        and (w.user_id = p.id or public.wa_chave_tel(w.telefone) = public.wa_chave_tel(p.telefone)))
  )
  select b.id, b.email, b.nome,
    (coalesce(b.last_sign_in_at > now() - interval '7 days', false)::int * 40
   + coalesce(b.last_sign_in_at > now() - interval '30 days', false)::int * 20
   + least((select count(*) from imovel_visto v where v.user_id = b.id and v.visto_em > now() - interval '30 days'), 10) * 3
   + least((select count(*) from analises_mercado a where a.user_id = b.id), 5) * 5
   + (exists (select 1 from emails_log e where e.user_id = b.id and (e.aberto_em > now() - interval '30 days' or e.clicado_em > now() - interval '30 days')))::int * 15
   + (exists (select 1 from emails_log e where e.user_id = b.id and e.clicado_em > now() - interval '30 days'))::int * 10
   + coalesce(b.created_at > now() - interval '30 days', false)::int * 10)::int as pontos
    from base b
   order by pontos desc, b.created_at desc;
$function$;
