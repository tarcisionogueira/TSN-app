-- Modelos de mensagem do WhatsApp: quanto cada um é usado pela equipe (10/12, dono).
-- A tela de Atendimento ordena o seletor pelos mais usados ("quanto mais usado, mais acessível").
-- Só o servidor escreve (api/atendimento-modelos.js, service key); RLS sem política = ninguém lê
-- pelo navegador — a tela recebe a contagem junto com a lista, pela rota.
create table if not exists public.wa_modelos_uso (
  nome       text primary key,
  usos       integer not null default 0,
  ultimo_em  timestamptz,
  ultimo_por uuid
);
alter table public.wa_modelos_uso enable row level security;
comment on table public.wa_modelos_uso is 'Contagem de envios por modelo de WhatsApp (seletor do Atendimento ordena por usos).';

create or replace function public.wa_modelo_usado(p_nome text, p_por uuid)
returns integer language sql security definer set search_path = public as $$
  insert into public.wa_modelos_uso (nome, usos, ultimo_em, ultimo_por)
  values (p_nome, 1, now(), p_por)
  on conflict (nome) do update set usos = wa_modelos_uso.usos + 1, ultimo_em = now(), ultimo_por = excluded.ultimo_por
  returning usos;
$$;
revoke all on function public.wa_modelo_usado(text, uuid) from public, anon, authenticated;
