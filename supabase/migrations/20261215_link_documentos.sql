-- Link para o assessorado enviar os próprios documentos, sem login (dono, 15/12). O código autoriza só ENTREGAR
-- arquivo na conta de uma pessoa; nada é lido por ele. Guarda-se o hash: vazar a tabela não abre link nenhum.
create table if not exists public.link_documentos (
  codigo_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  criado_por uuid references auth.users(id) on delete set null,
  criado_em timestamptz not null default now(),
  expira_em timestamptz not null,
  cancelado_em timestamptz,
  envios integer not null default 0,
  ultimo_envio_em timestamptz
);
create index if not exists link_documentos_user_idx on public.link_documentos (user_id);
create index if not exists link_documentos_criado_por_idx on public.link_documentos (criado_por);
alter table public.link_documentos enable row level security;
-- Sem política de propósito: só o servidor (service_role) lê e grava, por /api/link-documentos.
comment on table public.link_documentos is 'Links de envio de documentos pessoais pelo cliente. Só servidor (RLS sem política).';
