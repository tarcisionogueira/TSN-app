-- 04/12 (dono): resposta da caixa pessoal sai PELO Inbox do Resend, no mesmo fio. A API do Inbox não diz
-- em que conversa está uma mensagem solta; a primeira resposta procura (busca do Inbox) e guarda aqui,
-- para as seguintes não procurarem de novo. Nulo = ainda não procurado (ou mensagem fora do Inbox).
alter table public.email_caixa add column if not exists inbox_thread_id text;
comment on column public.email_caixa.inbox_thread_id is
  'Conversa (thread) do Inbox do Resend em que esta mensagem está. Gravada por api/_caixa-envio.js na primeira resposta.';
