-- 23/12 (dono): a IA do WhatsApp agenda a reunião da Assessoria na própria conversa, sem mandar o link.
-- Esta migração só ACRESCENTA: estado da reunião, histórico e funções atômicas que mexem nas duas agendas juntas
-- (`agenda_avaliacao` e `slots_reuniao`), e corrige os dois gatilhos. Nenhuma reserva existente é alterada:
-- reserva antiga fica com `estado` nulo e não recebe lembrete nem expira.
--
-- PARA DESFAZER: o fluxo novo é desligado por app_config `wa_agenda_modo` = {"modo":"desligado"}. As funções
-- anteriores dos gatilhos estão em 20261216f_agenda_grade_unica.sql (basta reaplicar os dois `create or replace function`
-- e os dois `create or replace trigger` de lá). Colunas e tabela novas podem ficar: ninguém mais as lê.
--
-- ACESSO: as funções são SECURITY INVOKER, as tabelas têm RLS e `agenda_exige_servidor()` recusa quem não é o servidor.
-- A equipe usa a tela, que passa pela rota /api/agenda-equipe (confere o papel).

alter table public.agenda_avaliacao
  add column if not exists estado text check (estado in ('provisoria', 'confirmada')),
  add column if not exists confirmada_em timestamptz,
  add column if not exists expira_em timestamptz,
  add column if not exists aviso_expira_em timestamptz,
  add column if not exists lembrete_em timestamptz,
  add column if not exists lembrete_status text,
  add column if not exists gcal_evento_id text;

comment on column public.agenda_avaliacao.estado is 'provisoria (esperando o sim) | confirmada | nulo = livre, ou reserva feita à mão antes de 23/12';
comment on column public.agenda_avaliacao.lembrete_em is 'Marcado ANTES do envio do lembrete: quem marca envia, ninguém envia duas vezes.';

-- Cancelar libera a linha do horário (o horário é único), então o que houve com a reunião fica guardado aqui.
create table if not exists public.agenda_avaliacao_historico (
  id bigint generated always as identity primary key,
  agenda_id bigint not null,
  inicio timestamptz not null,
  desfecho text not null check (desfecho in ('cancelada', 'remarcada', 'expirada')),
  motivo text,
  estado text,
  nome text, telefone text, email text, resumo text, origem text,
  meet_url text, reservado_em timestamptz, confirmada_em timestamptz, lembrete_em timestamptz,
  created_at timestamptz not null default now()
);
alter table public.agenda_avaliacao_historico enable row level security;

-- Falhas seguidas ao tentar agendar nesta conversa (duas = passa para o dono).
alter table public.wa_conversas add column if not exists agenda_tentativas int not null default 0;

create or replace function public.agenda_exige_servidor()
returns void language plpgsql security invoker set search_path = public as $$
begin
  if current_user not in ('service_role', 'postgres', 'supabase_admin') then
    raise exception 'sem_permissao' using errcode = '42501';
  end if;
end $$;

-- Mesmo telefone com ou sem 55 e com ou sem o 9º dígito: DDD + 8 últimos dígitos.
create or replace function public.agenda_chave_telefone(p text)
returns text language sql immutable set search_path = public as $$
  select case when length(n) >= 10 then left(n, 2) || right(n, 8) end
    from (select case when length(d) in (12, 13) and left(d, 2) = '55' then substr(d, 3) else d end as n
            from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x) y;
$$;

-- Prazo da provisória: 2 h contadas só entre 8h e 20h (Brasília). Reunião em menos de 3 h: até 15 min antes dela.
create or replace function public.agenda_prazo_provisoria(p_agora timestamptz, p_inicio timestamptz)
returns timestamptz language plpgsql stable set search_path = public as $$
declare
  v_limite timestamptz := p_inicio - interval '15 minutes';
  v_t timestamp := p_agora at time zone 'America/Sao_Paulo';
  v_falta interval := interval '2 hours';
  v_fim timestamp;
begin
  if p_inicio - p_agora < interval '3 hours' then return v_limite; end if;
  if v_t::time < time '08:00' then v_t := v_t::date + time '08:00';
  elsif v_t::time >= time '20:00' then v_t := (v_t::date + 1) + time '08:00'; end if;
  v_fim := v_t::date + time '20:00';
  if v_t + v_falta <= v_fim then v_t := v_t + v_falta;
  else v_t := (v_t::date + 1) + time '08:00' + (v_falta - (v_fim - v_t)); end if;
  return least(v_t at time zone 'America/Sao_Paulo', v_limite);
end $$;

create or replace function public.agenda_livres(p_antecedencia_min int default 60, p_limite int default 200)
returns table (id bigint, inicio timestamptz, duracao_min int)
language plpgsql stable security invoker set search_path = public as $$
begin
  perform public.agenda_exige_servidor();
  return query
    select a.id, a.inicio, a.duracao_min from public.agenda_avaliacao a
     where a.ativo and a.reservado_em is null
       and a.inicio >= now() + make_interval(mins => greatest(p_antecedencia_min, 0))
       and not exists (select 1 from public.slots_reuniao s where s.data_hora = a.inicio and not s.disponivel)
     order by a.inicio limit least(greatest(p_limite, 1), 500);
end $$;

-- Uso interno: guarda no histórico e devolve o horário às duas agendas (ou o deixa bloqueado).
create or replace function public.agenda_soltar(p_id bigint, p_desfecho text, p_motivo text, p_bloquear boolean default false)
returns void language plpgsql security invoker set search_path = public as $$
declare v_inicio timestamptz;
begin
  perform public.agenda_exige_servidor();
  insert into public.agenda_avaliacao_historico
    (agenda_id, inicio, desfecho, motivo, estado, nome, telefone, email, resumo, origem, meet_url, reservado_em, confirmada_em, lembrete_em)
  select a.id, a.inicio, p_desfecho, left(p_motivo, 300), a.estado, a.nome, a.telefone, a.email, a.resumo, a.origem, a.meet_url,
         a.reservado_em, a.confirmada_em, a.lembrete_em
    from public.agenda_avaliacao a where a.id = p_id and a.reservado_em is not null
  returning inicio into v_inicio;
  if v_inicio is null then return; end if;
  perform set_config('agenda.acoplando', '1', true);
  update public.agenda_avaliacao a
     set reservado_em = null, estado = null, confirmada_em = null, expira_em = null, aviso_expira_em = null,
         lembrete_em = null, lembrete_status = null, gcal_evento_id = null,
         nome = null, telefone = null, email = null, resumo = null, origem = null, ativo = not p_bloquear,
         -- A sala da reunião cancelada não pode ir para a próxima pessoa: volta o link fixo do horário.
         meet_url = case when a.meet_space is null then a.meet_url else coalesce(
           (select b.meet_url from public.agenda_avaliacao b
             where b.id <> a.id and b.meet_space is null and b.meet_url is not null
               and extract(hour from b.inicio at time zone 'America/Sao_Paulo') = extract(hour from a.inicio at time zone 'America/Sao_Paulo')
             order by b.inicio desc limit 1), a.meet_url) end,
         meet_space = null
   where a.id = p_id;
  update public.slots_reuniao s set disponivel = not p_bloquear
   where s.data_hora = v_inicio and s.reservado_por is null and s.disponivel = p_bloquear;
  perform set_config('agenda.acoplando', '0', true);
end $$;

/* Reserva o horário. Trava por telefone (um lead, uma reunião futura) e por horário (o segundo recebe 'indisponivel').
   p_remarcar: a pessoa já tem reunião e quer outro horário — o antigo é liberado na MESMA transação, e só se o novo couber. */
create or replace function public.agenda_reservar(
  p_inicio timestamptz, p_telefone text, p_nome text default null, p_origem text default null, p_confirmada boolean default false,
  p_email text default null, p_resumo text default null, p_antecedencia_min int default 60, p_remarcar boolean default false)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  v_chave text := public.agenda_chave_telefone(p_telefone);
  v_ant public.agenda_avaliacao%rowtype;
  v_novo public.agenda_avaliacao%rowtype;
begin
  -- regra_negocio: agenda.reuniao_assessoria
  perform public.agenda_exige_servidor();
  if v_chave is null then return jsonb_build_object('ok', false, 'motivo', 'telefone_invalido'); end if;
  perform pg_advisory_xact_lock(hashtext('agenda:' || v_chave));
  select * into v_ant from public.agenda_avaliacao
   where reservado_em is not null and inicio > now() and public.agenda_chave_telefone(telefone) = v_chave
   order by inicio limit 1;
  if v_ant.id is not null and v_ant.inicio = p_inicio then
    return jsonb_build_object('ok', true, 'ja_era', true, 'reserva', to_jsonb(v_ant));
  end if;
  if v_ant.id is not null and not p_remarcar then
    return jsonb_build_object('ok', false, 'motivo', 'ja_tem', 'reserva', to_jsonb(v_ant));
  end if;

  -- `for update` faz a segunda pessoa esperar a primeira terminar e então ver o horário já ocupado.
  select * into v_novo from public.agenda_avaliacao where inicio = p_inicio for update;
  if v_novo.id is null or not v_novo.ativo or v_novo.reservado_em is not null
     or v_novo.inicio < now() + make_interval(mins => greatest(p_antecedencia_min, 0)) then
    return jsonb_build_object('ok', false, 'motivo', 'indisponivel');
  end if;
  perform 1 from public.slots_reuniao where data_hora = p_inicio for update;
  if exists (select 1 from public.slots_reuniao where data_hora = p_inicio and not disponivel) then
    return jsonb_build_object('ok', false, 'motivo', 'indisponivel');
  end if;

  if v_ant.id is not null then
    -- Relê com trava: entre a leitura e aqui a equipe pode ter cancelado ou bloqueado o horário antigo.
    perform 1 from public.agenda_avaliacao where id = v_ant.id for update;
    perform public.agenda_soltar(v_ant.id, 'remarcada', 'remarcada para outro horário');
  end if;

  perform set_config('agenda.acoplando', '1', true);
  update public.agenda_avaliacao
     set reservado_em = now(), nome = left(p_nome, 120), telefone = p_telefone, email = coalesce(p_email, v_ant.email),
         resumo = coalesce(left(p_resumo, 1000), v_ant.resumo), origem = left(p_origem, 60),
         estado = case when p_confirmada then 'confirmada' else 'provisoria' end,
         confirmada_em = case when p_confirmada then now() end,
         expira_em = case when not p_confirmada then public.agenda_prazo_provisoria(now(), p_inicio) end,
         aviso_expira_em = null, lembrete_em = null, lembrete_status = null, gcal_evento_id = null
   where id = v_novo.id returning * into v_novo;
  update public.slots_reuniao set disponivel = false where data_hora = p_inicio and disponivel;
  perform set_config('agenda.acoplando', '0', true);
  return jsonb_build_object('ok', true, 'reserva', to_jsonb(v_novo), 'anterior', case when v_ant.id is not null then to_jsonb(v_ant) end);
end $$;

-- A reunião futura deste telefone, ou nulo.
create or replace function public.agenda_do_telefone(p_telefone text)
returns jsonb language plpgsql stable security invoker set search_path = public as $$
begin
  perform public.agenda_exige_servidor();
  return (select to_jsonb(a) from public.agenda_avaliacao a
           where a.reservado_em is not null and a.inicio > now()
             and public.agenda_chave_telefone(a.telefone) = public.agenda_chave_telefone(p_telefone)
           order by a.inicio limit 1);
end $$;

-- p_telefone nulo = a equipe confirmou pela tela.
create or replace function public.agenda_confirmar(p_id bigint, p_telefone text default null)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare v public.agenda_avaliacao%rowtype;
begin
  perform public.agenda_exige_servidor();
  select * into v from public.agenda_avaliacao where id = p_id for update;
  if v.id is null or v.reservado_em is null or v.inicio <= now()
     or (p_telefone is not null and public.agenda_chave_telefone(v.telefone) is distinct from public.agenda_chave_telefone(p_telefone)) then
    return jsonb_build_object('ok', false, 'motivo', 'sem_reserva');
  end if;
  if v.estado = 'confirmada' then return jsonb_build_object('ok', true, 'ja_era', true, 'reserva', to_jsonb(v)); end if;
  update public.agenda_avaliacao set estado = 'confirmada', confirmada_em = now(), expira_em = null
   where id = p_id returning * into v;
  return jsonb_build_object('ok', true, 'reserva', to_jsonb(v));
end $$;

create or replace function public.agenda_cancelar(p_id bigint, p_telefone text default null, p_motivo text default null, p_bloquear boolean default false)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare v public.agenda_avaliacao%rowtype;
begin
  perform public.agenda_exige_servidor();
  select * into v from public.agenda_avaliacao where id = p_id for update;
  if v.id is null or v.reservado_em is null
     or (p_telefone is not null and public.agenda_chave_telefone(v.telefone) is distinct from public.agenda_chave_telefone(p_telefone)) then
    return jsonb_build_object('ok', false, 'motivo', 'sem_reserva');
  end if;
  perform public.agenda_soltar(p_id, 'cancelada', p_motivo, p_bloquear);
  return jsonb_build_object('ok', true, 'reserva', to_jsonb(v));
end $$;

-- Bloqueia horário LIVRE. Com lead, devolve 'tem_lead' e não mexe: a tela mostra o nome e o texto antes.
create or replace function public.agenda_bloquear(p_id bigint)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare v public.agenda_avaliacao%rowtype;
begin
  perform public.agenda_exige_servidor();
  select * into v from public.agenda_avaliacao where id = p_id for update;
  if v.id is null then return jsonb_build_object('ok', false, 'motivo', 'nao_existe'); end if;
  if v.reservado_em is not null then return jsonb_build_object('ok', false, 'motivo', 'tem_lead', 'reserva', to_jsonb(v)); end if;
  perform set_config('agenda.acoplando', '1', true);
  update public.agenda_avaliacao set ativo = false where id = p_id;
  update public.slots_reuniao set disponivel = false where data_hora = v.inicio and disponivel;
  perform set_config('agenda.acoplando', '0', true);
  return jsonb_build_object('ok', true, 'inicio', v.inicio);
end $$;

create or replace function public.agenda_liberar(p_id bigint)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare v public.agenda_avaliacao%rowtype;
begin
  perform public.agenda_exige_servidor();
  select * into v from public.agenda_avaliacao where id = p_id for update;
  if v.id is null then return jsonb_build_object('ok', false, 'motivo', 'nao_existe'); end if;
  if v.reservado_em is not null or exists (select 1 from public.slots_reuniao where data_hora = v.inicio and reservado_por is not null) then
    return jsonb_build_object('ok', false, 'motivo', 'tem_reuniao');
  end if;
  perform set_config('agenda.acoplando', '1', true);
  update public.agenda_avaliacao set ativo = true where id = p_id;
  update public.slots_reuniao set disponivel = true where data_hora = v.inicio and not disponivel;
  perform set_config('agenda.acoplando', '0', true);
  return jsonb_build_object('ok', true, 'inicio', v.inicio);
end $$;

-- Provisórias: avisa 30 min antes de liberar (uma vez) e libera as vencidas. Quem recebe a linha é quem avisa o dono.
create or replace function public.agenda_provisorias_rodada()
returns jsonb language plpgsql security invoker set search_path = public as $$
declare v public.agenda_avaliacao%rowtype; v_avisar jsonb; v_vencidas jsonb := '[]'::jsonb;
begin
  perform public.agenda_exige_servidor();
  for v in select * from public.agenda_avaliacao where estado = 'provisoria' and expira_em <= now() for update skip locked loop
    perform public.agenda_soltar(v.id, 'expirada', 'sem confirmação no prazo');
    v_vencidas := v_vencidas || to_jsonb(v);
  end loop;
  with x as (update public.agenda_avaliacao set aviso_expira_em = now()
              where estado = 'provisoria' and aviso_expira_em is null and expira_em > now() and expira_em <= now() + interval '30 minutes'
             returning *)
  select coalesce(jsonb_agg(to_jsonb(x)), '[]'::jsonb) into v_avisar from x;
  return jsonb_build_object('avisar', v_avisar, 'vencidas', v_vencidas);
end $$;

-- Lembrete de 1 h: marca ANTES de devolver, então cada reunião sai uma vez só. Quem reservou há pouco (menos de 1h30
-- antes da reunião) acabou de receber o link e o pedido de confirmação: não recebe outro. p_telefones: só estes (modo teste).
create or replace function public.agenda_lembretes_pegar(p_telefones text[] default null)
returns setof public.agenda_avaliacao language plpgsql security invoker set search_path = public as $$
begin
  perform public.agenda_exige_servidor();
  return query
    update public.agenda_avaliacao a set lembrete_em = now(), lembrete_status = 'enviando'
     where a.estado in ('provisoria', 'confirmada') and a.lembrete_em is null
       and a.inicio > now() + interval '5 minutes' and a.inicio <= now() + interval '61 minutes'
       and a.reservado_em < a.inicio - interval '90 minutes'
       and (p_telefones is null or public.agenda_chave_telefone(a.telefone) in (select public.agenda_chave_telefone(t) from unnest(p_telefones) t))
    returning a.*;
end $$;

-- GATILHOS: valem para quem mexe direto nas tabelas (agendar-reuniao.js, painel do Supabase). As funções acima
-- atualizam os dois lados sozinhas e ligam `agenda.acoplando`.
create or replace function public.agenda_acoplar_avaliacao()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if current_setting('agenda.acoplando', true) = '1' then return new; end if;
  perform set_config('agenda.acoplando', '1', true);
  if old.reservado_em is null and new.reservado_em is not null then
    -- Slot indisponível SEM dono é bloqueio da agenda: também recusa (antes só recusava com reservado_por).
    if exists (select 1 from slots_reuniao where data_hora = new.inicio and not disponivel) then
      raise exception 'horario_ocupado' using errcode = 'P0409';
    end if;
    update slots_reuniao set disponivel = false where data_hora = new.inicio and disponivel;
  elsif old.reservado_em is not null and new.reservado_em is null then
    if new.ativo then update slots_reuniao set disponivel = true where data_hora = new.inicio and not disponivel and reservado_por is null; end if;
  elsif new.reservado_em is null and old.ativo and not new.ativo then
    update slots_reuniao set disponivel = false where data_hora = new.inicio and disponivel;
  elsif new.reservado_em is null and not old.ativo and new.ativo then
    if exists (select 1 from slots_reuniao where data_hora = new.inicio and reservado_por is not null) then
      raise exception 'horario_ocupado' using errcode = 'P0409';
    end if;
    update slots_reuniao set disponivel = true where data_hora = new.inicio and not disponivel;
  end if;
  perform set_config('agenda.acoplando', '0', true);
  return new;
end $$;

create or replace function public.agenda_acoplar_slot()
returns trigger language plpgsql security invoker set search_path = public as $$
begin
  if current_setting('agenda.acoplando', true) = '1' then return new; end if;
  perform set_config('agenda.acoplando', '1', true);
  if old.disponivel and not new.disponivel then
    if new.reservado_por is not null and exists (select 1 from agenda_avaliacao where inicio = new.data_hora and reservado_em is not null) then
      raise exception 'horario_ocupado' using errcode = 'P0409';
    end if;
    update agenda_avaliacao set ativo = false where inicio = new.data_hora and reservado_em is null and ativo;
  elsif not old.disponivel and new.disponivel then
    if exists (select 1 from agenda_avaliacao where inicio = new.data_hora and reservado_em is not null) then
      raise exception 'horario_ocupado' using errcode = 'P0409';
    end if;
    update agenda_avaliacao set ativo = true where inicio = new.data_hora and reservado_em is null and not ativo
       and not exists (select 1 from slots_reuniao s where s.data_hora = new.data_hora and not s.disponivel and s.id <> new.id);
  end if;
  perform set_config('agenda.acoplando', '0', true);
  return new;
end $$;

create or replace trigger agenda_acoplar_avaliacao after update of reservado_em, ativo on public.agenda_avaliacao
  for each row execute function public.agenda_acoplar_avaliacao();

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('agenda.reuniao_assessoria',
        '{"provisoria_horas_uteis":2,"antecedencia_min":60,"reunioes_futuras_por_lead":1,"lembrete_min":60}'::jsonb,
        'Dono, 23/12: a IA reserva a reunião da Assessoria na conversa. Provisória por 2 h (contadas das 8h às 20h; reunião em menos de 3 h segura até 15 min antes), antecedência mínima de 1 h, uma reunião futura por lead, lembrete 1 h antes.',
        array['agenda_reservar'], true)
on conflict (chave) do nothing;

-- Chave do fluxo: desligado (link /agendar) | teste (só os números de "teste") | ligado. Nasce desligada.
insert into public.app_config (key, value) values ('wa_agenda_modo', '{"modo":"desligado","teste":[]}')
on conflict (key) do nothing;
