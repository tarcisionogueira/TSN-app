-- E-mail com hora marcada (11/12, lembrete da palestra para segunda 14/12). A drenagem só pega linha sem data ou
-- com a data já passada. Nula = como sempre.
alter table public.emails_fila add column if not exists agendado_para timestamptz;
create index if not exists emails_fila_agendado_idx on public.emails_fila (agendado_para) where status = 'pendente' and agendado_para is not null;
