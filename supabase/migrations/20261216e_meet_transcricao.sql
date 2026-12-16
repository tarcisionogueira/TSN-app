-- 16/12 (dono): reuniões pelo Google Meet COM TRANSCRIÇÃO, sala própria por reunião, e a transcrição
-- guardada para aprender e melhorar a operação. Vale para a avaliação individual (/agendar) e para a
-- reunião com o analista (Caso / Admin).

-- Credencial Google (OAuth do dono) gravada pela tela "Conectar Google" (api/google-oauth.js).
-- Só o servidor lê: RLS ligada e nenhuma política.
create table if not exists public.google_credencial (
  id smallint primary key default 1 check (id = 1),
  refresh_token text not null,
  escopos text,
  email text,
  conectado_em timestamptz not null default now(),
  ultimo_erro text,
  ultimo_erro_em timestamptz
);
alter table public.google_credencial enable row level security;

-- Cada sala do Meet criada pelo app, para o coletor de transcrições saber o que buscar e quando.
create table if not exists public.meet_salas (
  id bigserial primary key,
  space_name text not null unique,          -- 'spaces/...'
  meeting_uri text not null,
  meeting_code text,
  origem text not null check (origem in ('avaliacao', 'analista', 'solicitacao')),
  ref_id text,                               -- id da reserva / reunião / solicitação de origem
  titulo text,
  inicio timestamptz not null,
  transcricao_auto boolean not null default false,  -- o Google aceitou ligar a transcrição sozinha?
  status text not null default 'aguardando' check (status in ('aguardando', 'transcrita', 'sem_transcricao')),
  tentativas int not null default 0,
  ultimo_erro text,
  verificado_em timestamptz,
  criado_em timestamptz not null default now()
);
alter table public.meet_salas enable row level security;
create index if not exists meet_salas_pendentes_idx on public.meet_salas (inicio) where status = 'aguardando';

alter table public.transcricoes_reuniao add column if not exists meet_space text;
alter table public.transcricoes_reuniao add column if not exists origem text;
alter table public.transcricoes_reuniao add column if not exists ref_id text;
create unique index if not exists transcricoes_reuniao_meet_uidx on public.transcricoes_reuniao (meet_space) where meet_space is not null;

alter table public.agenda_avaliacao add column if not exists meet_space text;
