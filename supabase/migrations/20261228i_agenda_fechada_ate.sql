-- 28/12 (dono): "feche as agendas que estão abertas para esse ano". Horário que vaga antes desta data não reabre sozinho.
-- Para reabrir antes, mude o valor da regra ou libere o horário na tela da agenda.
insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('agenda.fechada_ate', '{"ate":"2027-01-01T00:00:00-03:00"}'::jsonb,
  'Dono, 28/12: agenda fechada até o fim de 2026. As reuniões já marcadas continuam; horário que vagar antes desta data fica fechado.',
  array['agenda_soltar'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, aplicada_por = excluded.aplicada_por, ativo = true;

create or replace function public.agenda_soltar(p_id bigint, p_desfecho text, p_motivo text, p_bloquear boolean default false)
 returns void language plpgsql set search_path to 'public' as $function$
declare v_inicio timestamptz; v_bloquear boolean;
begin
  perform public.agenda_exige_servidor();
  insert into public.agenda_avaliacao_historico
    (agenda_id, inicio, desfecho, motivo, estado, nome, telefone, email, resumo, origem, meet_url, reservado_em, confirmada_em, lembrete_em)
  select a.id, a.inicio, p_desfecho, left(p_motivo, 300), a.estado, a.nome, a.telefone, a.email, a.resumo, a.origem, a.meet_url,
         a.reservado_em, a.confirmada_em, a.lembrete_em
    from public.agenda_avaliacao a where a.id = p_id and a.reservado_em is not null
  returning inicio into v_inicio;
  if v_inicio is null then return; end if;
  -- regra_negocio: agenda.fechada_ate
  v_bloquear := coalesce(p_bloquear, false) or exists (
    select 1 from public.regra_negocio r where r.chave = 'agenda.fechada_ate' and r.ativo and v_inicio < (r.valor->>'ate')::timestamptz);
  perform set_config('agenda.acoplando', '1', true);
  update public.agenda_avaliacao a
     set reservado_em = null, estado = null, confirmada_em = null, expira_em = null, aviso_expira_em = null,
         lembrete_em = null, lembrete_status = null, gcal_evento_id = null,
         nome = null, telefone = null, email = null, resumo = null, origem = null, ativo = not v_bloquear,
         meet_url = case when a.meet_space is null then a.meet_url else coalesce(
           (select b.meet_url from public.agenda_avaliacao b
             where b.id <> a.id and b.meet_space is null and b.meet_url is not null
               and extract(hour from b.inicio at time zone 'America/Sao_Paulo') = extract(hour from a.inicio at time zone 'America/Sao_Paulo')
             order by b.inicio desc limit 1), a.meet_url) end,
         meet_space = null
   where a.id = p_id;
  update public.slots_reuniao s set disponivel = not v_bloquear
   where s.data_hora = v_inicio and s.reservado_por is null and s.disponivel = v_bloquear;
  perform set_config('agenda.acoplando', '0', true);
end $function$;
