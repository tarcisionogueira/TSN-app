-- Fila de inscrição (palestra/conta) que o SERVIDOR conclui pela mesma porta da Homio (/api/homio-lead).
-- Nasceu em 12/12: duas pessoas ouviram "vaga garantida" no WhatsApp e a inscrição nunca rodou. A porta exige
-- um segredo que só a Vercel tem, então a sessão (ou qualquer fluxo que falhou) enfileira aqui e o
-- homio-reenvio-cron (10 em 10 min) conclui. Também recebe toda inscrição do chat que falhou (_wa-conta).
create table if not exists public.inscricao_fila (
  id bigserial primary key,
  email text not null,
  nome text,
  telefone text,
  campanha text not null default 'lancamento',
  origem text,
  status text not null default 'pendente' check (status in ('pendente','feito','erro')),
  tentativas int not null default 0,
  resultado text,
  criado_em timestamptz not null default now(),
  feito_em timestamptz
);
create unique index if not exists inscricao_fila_aberta_uk on public.inscricao_fila (lower(email), campanha) where status = 'pendente';
alter table public.inscricao_fila enable row level security; -- só o servidor (service_role) lê/escreve
comment on table public.inscricao_fila is 'Inscrições a concluir via /api/homio-lead pelo homio-reenvio-cron (12/12).';
