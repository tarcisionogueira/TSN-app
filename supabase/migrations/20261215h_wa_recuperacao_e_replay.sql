-- Recuperação de venda e nova transmissão da palestra, com link individual (15/12). Aplicada em 15/12.
alter table public.wa_conversas add column if not exists replay_interesse_em timestamptz;
comment on column public.wa_conversas.replay_interesse_em is 'Pediu o link da nova transmissão da palestra (marcador [[REPLAY]] da IA). Recebe o link individual na hora.';
create table if not exists public.wa_recuperacao (
  id bigint generated always as identity primary key,
  campanha text not null,
  telefone text not null,
  grupo text not null,
  texto text not null,
  situacao text not null default 'rascunho' check (situacao in ('rascunho','liberado','enviando','enviado','pulado','erro')),
  enviar_apos timestamptz,
  motivo text,
  wamid text,
  enviado_em timestamptz,
  criado_em timestamptz not null default now(),
  unique (campanha, telefone)
);
alter table public.wa_recuperacao enable row level security;
comment on table public.wa_recuperacao is 'Mensagem individual em texto livre (só dentro da janela de 24 h, WhatsApp oficial). Só sai com situacao=liberado, depois do ok do dono. Enviada por api/_wa-recuperacao.js.';
