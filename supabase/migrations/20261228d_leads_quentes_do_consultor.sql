-- 28/12 (dono): na lista "Leads quentes sem reunião", o consultor (Romualdo) só vê quem é ligado ao curso (agenda_consultor_ve).
-- O filtro fica ANTES do limite de 60; `reunioes_leads_quentes()` continua valendo para quem vê tudo.
create or replace function public.reunioes_leads_quentes_de(p_consultor boolean)
returns table(telefone text, nome text, chamado_id uuid, temperatura text, interesse text, ultima_msg_em timestamptz)
language plpgsql stable set search_path to 'public' as $function$
begin
  perform public.agenda_exige_servidor();
  return query
    select w.telefone, coalesce(nullif(p.nome, ''), w.nome), w.chamado_id, c.temperatura::text, w.interesse, w.ultima_msg_deles_em
      from public.wa_conversas w
      left join public.perfis p on p.id = w.user_id
      left join public.chamados c on c.id = w.chamado_id
     where w.optout_em is null and w.ultima_msg_deles_em > now() - interval '30 days'
       and (w.interesse = 'assessoria' or w.dossie->>'caminho' = 'arrematar' or p.perfil_ia->>'caminho' = 'arrematar')
       and coalesce(p.role, '') not in ('admin', 'analista', 'consultor', 'advogado', 'assessorado')
       and not exists (select 1 from public.agenda_avaliacao a
                        where a.reservado_em is not null and a.inicio > now()
                          and public.agenda_chave_telefone(a.telefone) = public.agenda_chave_telefone(w.telefone))
       and (not coalesce(p_consultor, true) or public.agenda_consultor_ve(w.telefone, 'infinity'))
     order by (c.temperatura = 'quente') desc nulls last, w.ultima_msg_deles_em desc
     limit 60;
end $function$;
revoke all on function public.reunioes_leads_quentes_de(boolean) from public, anon, authenticated;
grant execute on function public.reunioes_leads_quentes_de(boolean) to service_role;

create or replace function public.reunioes_leads_quentes()
returns table(telefone text, nome text, chamado_id uuid, temperatura text, interesse text, ultima_msg_em timestamptz)
language sql stable set search_path to 'public' as $function$
  select * from public.reunioes_leads_quentes_de(false);
$function$;
