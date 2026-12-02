-- 02/12 — Roteamento de e-mail com anexo (arena do dono, passos 2–7). Ver api/_roteador-anexos.js e
-- api/rotear-anexos-cron.js. Só cria/acrescenta; nada é apagado.
--
-- email_caixa.roteamento_status: o desfecho de TODO e-mail de entrada com anexo, para que nenhum suma calado:
--   ja_roteado (o ramo do leiloeiro/caso já levou) · gravado (o cron levou ao lote/caso) · triagem (sem prova:
--   a equipe decide) · ruido (lista de ruído, reversível) · atendimento (virou chamado) · erro (o cron falhou,
--   com o motivo em roteamento->>'motivo').
alter table public.email_caixa
  add column if not exists roteamento jsonb,
  add column if not exists roteamento_status text,
  add column if not exists roteado_em timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'email_caixa_roteamento_status_check') then
    alter table public.email_caixa add constraint email_caixa_roteamento_status_check
      check (roteamento_status in ('ja_roteado','gravado','triagem','ruido','atendimento','erro'));
  end if;
end $$;

create index if not exists email_caixa_roteamento_pendente_idx
  on public.email_caixa (criado_em) where direcao = 'entrada' and roteamento_status is null;
create index if not exists email_caixa_roteamento_triagem_idx
  on public.email_caixa (roteado_em) where roteamento_status in ('triagem','erro');

-- Confirmação automática ao remetente: UMA por conversa (chave), registrada ANTES do envio — a reentrega,
-- a corrida entre duas rodadas e o laço de resposta-automática-respondendo-resposta-automática batem aqui.
create table if not exists public.email_autoresposta (
  chave       text primary key,
  email_id    uuid,
  destinatario text not null,
  status      text not null default 'pendente' check (status in ('pendente','enviada','falhou')),
  erro        text,
  criado_em   timestamptz not null default now()
);
alter table public.email_autoresposta enable row level security; -- só o servidor (service key)

-- A fila que a equipe olha (e o ritual de abertura conta).
create or replace view public.email_triagem with (security_invoker = true) as
  select id, criado_em, caixa, de_email, de_nome, assunto, anexos, roteamento, roteamento_status, roteado_em
    from public.email_caixa
   where direcao = 'entrada' and roteamento_status in ('triagem','erro');

-- Resumo de custo zero para o ritual (CLAUDE.md 1b): o que está parado e o que ninguém roteou.
create or replace function public.email_roteamento_resumo()
returns table(situacao text, qtd bigint, mais_antigo timestamptz)
language sql stable security invoker set search_path to 'public'
as $$
  select coalesce(roteamento_status, '(sem roteamento)'), count(*), min(criado_em)
    from public.email_caixa
   where direcao = 'entrada' and jsonb_typeof(anexos) = 'array' and jsonb_array_length(anexos) > 0
     and criado_em > now() - interval '60 days'
   group by 1 order by 2 desc;
$$;
