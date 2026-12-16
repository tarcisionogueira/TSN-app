-- 16/12 (dono): agenda da avaliação individual de Assessoria, 21 a 24/12, 9h, 10h, 14h e 15h (Brasília).
-- Só o servidor lê e grava (api/agenda-avaliacao.js, service key): RLS ligada e sem política.
create table if not exists public.agenda_avaliacao (
  id bigserial primary key,
  inicio timestamptz not null unique,
  duracao_min int not null default 60,
  meet_url text,
  ativo boolean not null default true,
  reservado_em timestamptz,
  nome text, telefone text, email text, resumo text, origem text,
  created_at timestamptz not null default now()
);
alter table public.agenda_avaliacao enable row level security;
-- Os 16 horários foram inseridos em produção com os links do Google Meet de cada horário. Os links ficam fora
-- do repositório (público): para abrir mais horários, insira `inicio` e `meet_url` direto no banco.
