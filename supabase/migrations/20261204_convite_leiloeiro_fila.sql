-- 04/12 — Convite aos leiloeiros SEM site (e sites pequenos com imóvel) das juntas comerciais (aprovado pelo dono).
-- Texto: apresenta a BidPro (plataforma de INVESTIDORES, não sistema de leiloeiro), pergunta por onde o leiloeiro
-- divulga os lotes e oferece integração ou cadastro. Envio: api/convites-leiloeiros-cron.js, até 20 por dia útil,
-- pela reserva de orçamento do Resend (nunca tira vaga do transacional de cliente/jurídico).
create table if not exists public.convite_leiloeiro_fila (
  id           bigserial primary key,
  junta_id     bigint,
  nome         text not null,
  email        text not null unique,
  uf           text,
  variante     text not null default 'sem_site' check (variante in ('sem_site','site_pequeno')),
  dominio      text,
  parceiro_id  uuid,
  campanha     text not null default 'junta_sem_site_0412',
  status       text not null default 'pendente' check (status in ('pendente','enviado','falhou','sair','descartado')),
  tentativas   int not null default 0,
  erro         text,
  enviado_em   timestamptz,
  criado_em    timestamptz not null default now()
);
alter table public.convite_leiloeiro_fila enable row level security; -- só o servidor (service key)
create index if not exists convite_leiloeiro_fila_pend_idx on public.convite_leiloeiro_fila (id) where status = 'pendente';

-- Carga: 1 linha por e-mail (o mesmo e-mail em 2 cadastros = 1 convite). Fora: quem já está em leiloeiros_parceiros
-- (convidado/pendente/ativo) e e-mail suprimido por bounce/reclamação.
insert into public.convite_leiloeiro_fila (junta_id, nome, email, uf, variante, dominio)
select distinct on (lower(btrim(j.email)))
       j.id, initcap(lower(btrim(j.nome))), lower(btrim(j.email)), j.uf,
       case when j.dominio is null then 'sem_site' else 'site_pequeno' end,
       lower(regexp_replace(btrim(j.dominio), '^www\.', ''))
  from public.leiloeiro_junta j
 where j.situacao = 'ATIVO'
   and nullif(btrim(j.email), '') is not null
   and lower(btrim(j.email)) ~ '^[^@\s,;]+@[^@\s,;]+\.[a-z]{2,}$'
   and (j.coletado_status = 'sem_site'
        or lower(regexp_replace(btrim(coalesce(j.dominio,'')), '^www\.', '')) in (
          'wrleiloes.com.br','leiloesbrasilto.com.br','luizcampolina.com.br','innvestleilao.com.br','agleiloes.com.br',
          'zallileiloes.com.br','hcleiloes.com.br','albuquerquelins.com.br','mnleilao.com.br','torresleiloes.com.br',
          'reginaaudeleiloes.com.br','leiloeirobonatto.com','daux.com.br'))
   and not exists (select 1 from public.leiloeiros_parceiros p where lower(p.email) = lower(btrim(j.email)))
   and not exists (select 1 from public.emails_supressao s where lower(s.destinatario) = lower(btrim(j.email)) and s.suprimido)
 order by lower(btrim(j.email)), j.id
on conflict (email) do nothing;

insert into public.app_config (key, value) values ('convites_leiloeiros_ativo', 'true')
on conflict (key) do nothing;
