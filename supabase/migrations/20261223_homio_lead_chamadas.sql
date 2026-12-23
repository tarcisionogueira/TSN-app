-- 23/12 — Rastro de TODA chamada ao /api/homio-lead (pedido do dono, investigação dos leads perdidos).
--
-- Por quê: de 13/12 em diante a Meta passou a contar 2 a 3x mais leads do que chegavam ao BidPro (ex.: 21/12,
-- 80 "Lead" do navegador × 27 linhas novas em homio_leads). A rota não deixava rastro do que recebia: chamada
-- repetida (mesmo e-mail + campanha) volta `repetido` sem gravar nada, e as recusas (401/400/429/502) só iam para
-- o log da Vercel, que guarda pouco. Sem isso não dá para separar "o servidor da página não chamou" de "chamou e
-- foi absorvido/recusado aqui". Agora cada chamada vira uma linha, com o desfecho.
--
-- PII: o e-mail entra só como sha256 (minúsculo, sem espaços). Basta para contar pessoas distintas e cruzar com
-- homio_leads: encode(extensions.digest(lower(trim(email)), 'sha256'), 'hex').
-- Só o servidor (service role) lê e escreve: RLS ligada, nenhuma política, escrita do anon/authenticated revogada.

create table if not exists public.homio_lead_chamadas (
  id             bigint generated always as identity primary key,
  recebido_em    timestamptz not null default now(),
  status_http    integer not null,
  resultado      text,            -- conta_criada | ja_tinha_conta | repetido:<situacao> | erro:<motivo curto>
  campanha_param text,            -- ?campanha= da URL (a sincronia manda lancamento-sync / retroativo-2026)
  email_sha256   text,
  contact_id     text,
  utm_source     text,
  utm_medium     text,
  utm_campaign   text,
  utm_content    text,
  utm_term       text,
  duracao_ms     integer
);

create index if not exists homio_lead_chamadas_recebido_idx on public.homio_lead_chamadas (recebido_em);

alter table public.homio_lead_chamadas enable row level security;
revoke insert, update, delete, truncate on public.homio_lead_chamadas from anon, authenticated;

comment on table public.homio_lead_chamadas is
  'Uma linha por chamada ao /api/homio-lead, com o desfecho (inclusive repetidas e recusadas). E-mail só como sha256. Escrita: api/homio-lead.js.';
