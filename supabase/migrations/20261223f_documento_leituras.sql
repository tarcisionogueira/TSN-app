-- LEITURA ÚNICA DOS DOCUMENTOS (23/12, pedido do dono): a primeira análise do lote lê matrícula, edital, regras e anexos
-- na íntegra e guarda os apontamentos; o documental/jurídico reaproveita. Uma linha por arquivo (impressão do conteúdo).
-- Contém nome e CPF de partes: RLS ligada SEM política = só o servidor lê. Apagado o lote, apaga junto.
create table if not exists public.documento_leituras (
  imovel_id uuid not null references public.imoveis_leilao(id) on delete cascade,
  hash text not null,
  modelo text not null,
  versao int not null,
  rotulo text,
  tipo text,
  leitura jsonb,
  completa boolean not null default false,
  motivo text,
  custo_micro bigint,
  ms int,
  criado_em timestamptz not null default now(),
  primary key (imovel_id, hash, modelo)
);
alter table public.documento_leituras enable row level security;
comment on table public.documento_leituras is 'Leitura integral de cada documento do lote. completa=false (motivo) nunca substitui o arquivo no documental.';

-- Fila para ler sem clique: insert into leitura_pedidos (imovel_id) values ('<uuid>'); — atendida pelo relatorio-fila-cron.
create table if not exists public.leitura_pedidos (
  id bigint generated always as identity primary key,
  imovel_id uuid not null references public.imoveis_leilao(id) on delete cascade,
  modelo text,
  status text not null default 'pendente' check (status in ('pendente','processando','concluido','falha')),
  resultado jsonb,
  criado_em timestamptz not null default now(),
  concluido_em timestamptz
);
alter table public.leitura_pedidos enable row level security;
