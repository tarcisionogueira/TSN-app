-- 28/12 (dono): o consultor (Romualdo) só vê e só é avisado das reuniões de quem está ligado ao curso: comprou, veio pela
-- Homio/lançamento ou participou da palestra. Vale para reservas feitas a partir de `desde`; as anteriores ficam como estavam.
-- É só VISIBILIDADE da agenda: comissão e dono do cliente seguem em comercial.origem_cliente.
insert into public.regra_negocio (chave, valor, descricao, ativo, aplicada_por)
values ('agenda.visivel_consultor', '{"desde":"2026-12-28T12:30:00Z"}'::jsonb,
  'Dono, 28/12: o consultor (Romualdo) só vê na agenda e só recebe aviso das reuniões de quem está ligado ao curso (comprou curso, veio pela Homio/lançamento ou participou da palestra). As demais aparecem para ele como horário ocupado, sem nome. Vale para reservas a partir de "desde". Não muda comissão.',
  true, array['agenda_consultor_ve'])
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, ativo = true, aplicada_por = excluded.aplicada_por;

create or replace function public.agenda_consultor_ve(p_telefone text, p_reservado_em timestamptz default now())
returns boolean language sql stable security definer set search_path to 'public' as $$
  with k as (select public.wa_chave_tel(p_telefone) k)
  select coalesce(p_reservado_em < (select (valor->>'desde')::timestamptz from regra_negocio where chave = 'agenda.visivel_consultor' and ativo), false)
      or exists (select 1 from homio_leads h, k where h.campanha <> 'whatsapp' and public.wa_chave_tel(h.telefone) = k.k)
      or exists (select 1 from palestra_participantes p, k where public.wa_chave_tel(p.telefone) = k.k)
      or exists (select 1 from compras_produtos c, k where c.produto_tipo = 'curso' and c.status = 'ativo'
                  and (exists (select 1 from perfis p where p.id = c.user_id and public.wa_chave_tel(p.telefone) = k.k)
                    or exists (select 1 from wa_conversas w where w.user_id = c.user_id and public.wa_chave_tel(w.telefone) = k.k)));
$$;
revoke all on function public.agenda_consultor_ve(text, timestamptz) from public, anon, authenticated;
grant execute on function public.agenda_consultor_ve(text, timestamptz) to service_role;

-- Reservas que o consultor pode ver (tela da agenda).
create or replace function public.agenda_ids_do_consultor()
returns setof bigint language sql stable security definer set search_path to 'public' as $$
  select a.id from agenda_avaliacao a
   where a.reservado_em is not null and a.inicio > now() - interval '15 days'
     and public.agenda_consultor_ve(a.telefone, a.reservado_em);
$$;
revoke all on function public.agenda_ids_do_consultor() from public, anon, authenticated;
grant execute on function public.agenda_ids_do_consultor() to service_role;
