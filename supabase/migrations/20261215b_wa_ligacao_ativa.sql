-- LIGAÇÃO ATIVA PELO WHATSAPP OFICIAL (15/12, dono: "somente a ligação ativa e não receptivo", limite de R$ 50/mês).
-- A Meta cobra por pulso de 6 s (Brasil: R$ 0,0556/min na tabela em reais de out/2026). O freio é reserva: cada ligação
-- aberta segura o custo do tempo MÁXIMO dela, e só libera quando a Meta informa a duração real. Tarifa ou teto ilegível
-- = não liga (falha fechada). Só o servidor lê/grava: RLS ligada sem política; funções SECURITY INVOKER.
create table if not exists public.wa_ligacoes (
  id uuid primary key default gen_random_uuid(),
  chamado_id uuid not null references public.chamados(id),
  telefone text not null,
  iniciada_por uuid not null,
  iniciada_por_nome text,
  call_id text unique,
  status text not null default 'iniciando' check (status in ('iniciando','chamando','tocando','atendida','encerrada','recusada','nao_atendida','falhou')),
  sdp_resposta text,
  max_segundos integer not null check (max_segundos > 0),
  tarifa_min numeric not null check (tarifa_min > 0),
  criado_em timestamptz not null default now(),
  atendida_em timestamptz,
  encerrar_pedido_em timestamptz,
  encerrada_em timestamptz,
  duracao_s integer,
  custo numeric,
  custo_estimado boolean not null default false,
  motivo text
);
alter table public.wa_ligacoes enable row level security;
create index if not exists wa_ligacoes_criado_idx on public.wa_ligacoes (criado_em);
create index if not exists wa_ligacoes_abertas_idx on public.wa_ligacoes (telefone) where encerrada_em is null;
create index if not exists wa_ligacoes_chamado_idx on public.wa_ligacoes (chamado_id);

insert into public.app_config (key, value) values ('wa_ligacao_tarifa_min', '0.0556'), ('wa_ligacao_teto_mes', '50') on conflict (key) do nothing;

create or replace function public.wa_ligacao_gasto()
returns jsonb language plpgsql stable set search_path to 'public', 'pg_temp' as $$
declare v_tarifa numeric; v_teto numeric; v_gasto numeric;
begin
  select value::numeric into v_tarifa from app_config where key = 'wa_ligacao_tarifa_min';
  select value::numeric into v_teto from app_config where key = 'wa_ligacao_teto_mes';
  if v_tarifa is null or v_tarifa <= 0 or v_teto is null or v_teto < 0 then
    raise exception 'tarifa ou teto de ligação não configurado (app_config)';
  end if;
  select coalesce(sum(case when encerrada_em is not null then coalesce(custo, 0) else max_segundos * tarifa_min / 60 end), 0)
    into v_gasto from wa_ligacoes
   where criado_em >= date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo';
  return jsonb_build_object('gasto', round(v_gasto, 4), 'teto', v_teto, 'tarifa_min', v_tarifa);
end $$;

create or replace function public.wa_ligacao_reservar(p_chamado uuid, p_telefone text, p_user uuid, p_nome text)
returns jsonb language plpgsql set search_path to 'public', 'pg_temp' as $$
declare g jsonb; v_max integer; v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('wa_ligacao'));
  if exists (select 1 from wa_ligacoes where encerrada_em is null and encerrar_pedido_em is null
              and (telefone = p_telefone or iniciada_por = p_user)) then
    return jsonb_build_object('ok', false, 'motivo', 'em_andamento');
  end if;
  g := wa_ligacao_gasto();
  v_max := least(3600, floor(((g->>'teto')::numeric - (g->>'gasto')::numeric) / (g->>'tarifa_min')::numeric * 60))::integer;
  if v_max < 60 then return g || jsonb_build_object('ok', false, 'motivo', 'teto'); end if;
  insert into wa_ligacoes (chamado_id, telefone, iniciada_por, iniciada_por_nome, max_segundos, tarifa_min)
  values (p_chamado, p_telefone, p_user, p_nome, v_max, (g->>'tarifa_min')::numeric) returning id into v_id;
  return g || jsonb_build_object('ok', true, 'id', v_id, 'max_segundos', v_max);
end $$;

-- Eventos chegam fora de ordem e repetidos (a Meta avisa isso): o status só anda para a frente.
create or replace function public.wa_ligacao_evento(p_call_id text, p_id uuid, p_tipo text, p_sdp text default null,
  p_duracao integer default null, p_motivo text default null, p_estimado boolean default false)
returns jsonb language plpgsql set search_path to 'public', 'pg_temp' as $$
declare l wa_ligacoes%rowtype; v_dur integer; v_custo numeric; v_status text; v_ja boolean;
begin
  select * into l from wa_ligacoes where (p_id is not null and id = p_id) or (p_call_id is not null and call_id = p_call_id)
   order by (call_id is not distinct from p_call_id) desc limit 1 for update;
  if not found then return null; end if;
  v_ja := l.encerrada_em is not null;
  if p_call_id is not null and l.call_id is null then update wa_ligacoes set call_id = p_call_id where id = l.id; end if;

  if p_tipo = 'connect' then
    if v_ja or l.encerrar_pedido_em is not null then return jsonb_build_object('id', l.id, 'orfa', true); end if;
    update wa_ligacoes set sdp_resposta = coalesce(p_sdp, sdp_resposta), status = case when status = 'iniciando' then 'chamando' else status end where id = l.id;
  elsif p_tipo = 'ringing' then
    update wa_ligacoes set status = 'tocando' where id = l.id and status in ('iniciando', 'chamando');
  elsif p_tipo = 'accepted' then
    update wa_ligacoes set status = 'atendida', atendida_em = coalesce(atendida_em, now()) where id = l.id and encerrada_em is null;
  elsif p_tipo in ('rejected', 'terminate', 'falhou') then
    if v_ja and not (l.custo_estimado and p_tipo = 'terminate' and not p_estimado) then return jsonb_build_object('id', l.id, 'registrar', false); end if;
    v_dur := greatest(0, coalesce(p_duracao, case when p_tipo = 'terminate' and l.atendida_em is not null
               then ceil(extract(epoch from now() - l.atendida_em))::integer else 0 end));
    v_custo := ceil(v_dur / 6.0) * l.tarifa_min / 10;
    v_status := case when v_dur > 0 then 'encerrada' when p_tipo = 'rejected' then 'recusada' when p_tipo = 'falhou' then 'falhou' else 'nao_atendida' end;
    update wa_ligacoes set status = v_status, encerrada_em = coalesce(encerrada_em, now()), duracao_s = v_dur, custo = v_custo,
           custo_estimado = p_estimado, motivo = coalesce(left(p_motivo, 300), motivo), sdp_resposta = null where id = l.id;
    return jsonb_build_object('id', l.id, 'registrar', not v_ja and p_tipo <> 'falhou', 'status', v_status, 'duracao_s', v_dur,
      'chamado_id', l.chamado_id, 'telefone', l.telefone, 'iniciada_por', l.iniciada_por, 'nome', l.iniciada_por_nome, 'call_id', coalesce(l.call_id, p_call_id));
  end if;
  return jsonb_build_object('id', l.id);
end $$;
