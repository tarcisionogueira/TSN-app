-- 16/12 (dono): UMA grade para as duas agendas — avaliação individual da Assessoria (/agendar,
-- `agenda_avaliacao`) e reunião com analista (`slots_reuniao`). Horários de 1 h às 9h, 10h, 14h e 15h
-- (Brasília), segunda a sexta, sem feriados nacionais (eh_feriado_nacional). Reservar numa agenda tira o
-- mesmo horário da outra. A grade sai de `disponibilidade_analista` (editável na tela Admin > Equipe > Agenda).

-- 1. Disponibilidade do dono: Seg–Sex 09–11 e 14–16. As 3 linhas antigas (Seg/Qua/Sex 9–12) viram as manhãs
--    de Seg/Qua/Sex; as demais entram. Sem apagar nada.
update public.disponibilidade_analista set hora_fim = '11:00' where ativo and hora_inicio = '09:00' and hora_fim = '12:00';
insert into public.disponibilidade_analista (analista_id, dia_semana, hora_inicio, hora_fim, ativo)
select a.analista_id, g.dia, g.ini::time, g.fim::time, true
  from (select distinct analista_id from public.disponibilidade_analista where ativo) a
 cross join (values (2,'09:00','11:00'),(4,'09:00','11:00'),
                    (1,'14:00','16:00'),(2,'14:00','16:00'),(3,'14:00','16:00'),(4,'14:00','16:00'),(5,'14:00','16:00')) g(dia, ini, fim)
 where not exists (select 1 from public.disponibilidade_analista d
                    where d.analista_id = a.analista_id and d.dia_semana = g.dia and d.hora_inicio = g.ini::time and d.ativo);

-- 2. Gerador único (chamado por /api/gerar-slots: cron diário e botão do Admin). Idempotente.
create or replace function public.agenda_grade_horarios(p_dias int default 21)
returns table (analista_id uuid, inicio timestamptz) language sql stable set search_path = public as $$
  -- `dia` é DATE (não timestamptz): date + interval = timestamp local de Brasília, e só então `at time zone`.
  select d.analista_id, ((dia + make_interval(hours => h)) at time zone 'America/Sao_Paulo')
    from (select ((now() at time zone 'America/Sao_Paulo')::date + i) as dia from generate_series(1, p_dias) i) dd
    join public.disponibilidade_analista d on d.ativo and d.dia_semana = extract(dow from dd.dia)::int
   cross join lateral generate_series(extract(hour from d.hora_inicio)::int, extract(hour from d.hora_fim)::int - 1) h
   where extract(dow from dd.dia) between 1 and 5
     and not public.eh_feriado_nacional(dd.dia);
$$;

create or replace function public.agenda_grade_gerar(p_dias int default 21)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare v_slots int; v_aval int; v_dur int;
begin
  insert into public.slots_reuniao (analista_id, data_hora, duracao_min, disponivel)
  select g.analista_id, g.inicio, 60,
         not exists (select 1 from public.agenda_avaliacao a where a.inicio = g.inicio and a.reservado_em is not null)
    from public.agenda_grade_horarios(p_dias) g
  on conflict (analista_id, data_hora) do nothing;
  get diagnostics v_slots = row_count;

  -- Slot livre que coincide com a grade e nasceu na régua antiga de 30 min passa a ter 1 h.
  update public.slots_reuniao s set duracao_min = 60
   where s.disponivel and s.duracao_min <> 60 and s.data_hora > now()
     and exists (select 1 from public.agenda_grade_horarios(p_dias) g where g.analista_id = s.analista_id and g.inicio = s.data_hora);
  get diagnostics v_dur = row_count;

  -- Avaliação: um horário por início (a sala de reserva é o link fixo da mesma hora; a reserva cria sala própria).
  insert into public.agenda_avaliacao (inicio, duracao_min, meet_url, ativo)
  select x.inicio, 60,
         coalesce((select a.meet_url from public.agenda_avaliacao a
                    where a.meet_space is null and a.meet_url is not null
                      and extract(hour from a.inicio at time zone 'America/Sao_Paulo') = extract(hour from x.inicio at time zone 'America/Sao_Paulo')
                    order by a.inicio desc limit 1),
                  (select a.meet_url from public.agenda_avaliacao a where a.meet_space is null and a.meet_url is not null order by a.inicio desc limit 1)),
         not exists (select 1 from public.slots_reuniao s where s.data_hora = x.inicio and not s.disponivel)
    from (select distinct g.inicio from public.agenda_grade_horarios(p_dias) g) x
  on conflict (inicio) do nothing;
  get diagnostics v_aval = row_count;

  return jsonb_build_object('slots_novos', v_slots, 'slots_ajustados_1h', v_dur, 'avaliacao_novos', v_aval, 'dias', p_dias);
end $$;

-- 3. Acoplamento: reservar numa agenda ocupa o mesmo horário na outra. Duas reservas simultâneas do mesmo
--    horário: a segunda recebe 'horario_ocupado' (a API responde 409), nunca as duas passam.
create or replace function public.agenda_acoplar_slot()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if current_setting('agenda.acoplando', true) = '1' then return new; end if;
  perform set_config('agenda.acoplando', '1', true);
  if old.disponivel and not new.disponivel and new.reservado_por is not null then
    if exists (select 1 from agenda_avaliacao where inicio = new.data_hora and reservado_em is not null) then
      raise exception 'horario_ocupado' using errcode = 'P0409';
    end if;
    update agenda_avaliacao set ativo = false where inicio = new.data_hora and reservado_em is null and ativo;
  elsif not old.disponivel and new.disponivel then
    update agenda_avaliacao set ativo = true where inicio = new.data_hora and reservado_em is null and not ativo
       and not exists (select 1 from slots_reuniao s where s.data_hora = new.data_hora and not s.disponivel and s.id <> new.id);
  end if;
  perform set_config('agenda.acoplando', '0', true);
  return new;
end $$;

create or replace function public.agenda_acoplar_avaliacao()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if current_setting('agenda.acoplando', true) = '1' then return new; end if;
  perform set_config('agenda.acoplando', '1', true);
  if old.reservado_em is null and new.reservado_em is not null then
    if exists (select 1 from slots_reuniao where data_hora = new.inicio and not disponivel and reservado_por is not null) then
      raise exception 'horario_ocupado' using errcode = 'P0409';
    end if;
    update slots_reuniao set disponivel = false where data_hora = new.inicio and disponivel;
  end if;
  perform set_config('agenda.acoplando', '0', true);
  return new;
end $$;

create or replace trigger agenda_acoplar_slot after update of disponivel on public.slots_reuniao
  for each row execute function public.agenda_acoplar_slot();
create or replace trigger agenda_acoplar_avaliacao after update of reservado_em on public.agenda_avaliacao
  for each row execute function public.agenda_acoplar_avaliacao();

-- 4. A IA do WhatsApp passa a oferecer o /agendar sem data de fim (a grade é contínua).
update public.app_config set value = (value::jsonb || '{"agenda_ate":"2027-12-31T23:59:00Z"}'::jsonb)::text
 where key = 'wa_encontro_assessoria';
