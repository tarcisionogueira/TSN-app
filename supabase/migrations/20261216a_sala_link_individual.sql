-- Link individual da sala da palestra (16/12). Aplicada em 16/12.
create table if not exists public.wa_sala_links (
  codigo text primary key,
  telefone text not null,
  marca text not null,
  sala text not null,
  criado_em timestamptz not null default now(),
  aberto_em timestamptz,
  ultimo_em timestamptz,
  unique (telefone, marca)
);
alter table public.wa_sala_links enable row level security;
comment on table public.wa_sala_links is 'Link individual da sala da palestra (/palestra/<codigo>, api/sala.js). O codigo vai como utm_content: identifica a pessoa no relatorio do Hotwebinar mesmo quando a sala pede so o nome. Sem politica: so o servidor.';
