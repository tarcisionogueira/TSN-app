-- #671 (22/12): a fila não guardava cabeçalhos — e-mail de campanha represado pelo orçamento saía SEM
-- List-Unsubscribe one-click. A drenagem repassa esta coluna ao Resend.
alter table public.emails_fila add column if not exists headers jsonb;
