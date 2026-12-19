-- 19/12 (#582): acervo das conversas da Homio (Instagram, Facebook, TikTok, WhatsApp, SMS, e-mail) copiado pela
-- API da Integração Privada (escopo conversations*.readonly), para ligar a conversa ao resultado (conta, ativação,
-- compra) e, numa 2ª etapa, preencher o perfil do investidor a partir dela. Dado pessoal: só o servidor lê
-- (RLS ligada e nenhuma política; anon/authenticated sem grant). Quem grava: api/_homio-conversas.js.
create table if not exists public.homio_conversas (
  id text primary key,                 -- id da conversa na Homio
  contato_id text,
  nome text,
  email text,
  telefone text,
  canal text,                          -- último tipo de mensagem visto (TYPE_INSTAGRAM, TYPE_WHATSAPP...)
  ultima_msg_em timestamptz,           -- lastMessageDate da Homio quando sincronizada
  sincronizada_em timestamptz,
  mensagens int not null default 0,
  criado_em timestamptz not null default now()
);
create table if not exists public.homio_mensagens (
  id text primary key,                 -- id da mensagem na Homio (dedupe natural)
  conversa_id text not null references public.homio_conversas(id) on delete cascade,
  contato_id text,
  canal text,                          -- messageType da Homio
  direcao text,                        -- inbound | outbound
  texto text,
  ocorrido_em timestamptz,
  criado_em timestamptz not null default now()
);
create index if not exists homio_mensagens_conversa_idx on public.homio_mensagens (conversa_id, ocorrido_em);
create index if not exists homio_conversas_email_idx on public.homio_conversas (lower(email));
create index if not exists homio_conversas_contato_idx on public.homio_conversas (contato_id);
alter table public.homio_conversas enable row level security;
alter table public.homio_mensagens enable row level security;
revoke all on public.homio_conversas from anon, authenticated;
revoke all on public.homio_mensagens from anon, authenticated;
grant all on public.homio_conversas, public.homio_mensagens to service_role;

-- Resumo para a abertura de sessão / verificação da pendência: linhas por canal e quantas conversas já
-- casam com um perfil do BidPro pelo e-mail.
create or replace function public.homio_conversas_resumo()
returns table(canal text, conversas bigint, mensagens bigint, com_perfil bigint, ultima timestamptz)
language sql stable security definer set search_path = public as $$
  select coalesce(m.canal, '(sem tipo)'), count(distinct m.conversa_id), count(*),
         count(distinct m.conversa_id) filter (where exists (
           select 1 from auth.users u where lower(u.email) = lower(c.email))),
         max(m.ocorrido_em)
    from homio_mensagens m join homio_conversas c on c.id = m.conversa_id
   group by 1 order by 3 desc;
$$;
revoke all on function public.homio_conversas_resumo() from public, anon, authenticated;
grant execute on function public.homio_conversas_resumo() to service_role;
