-- 30/11 (pedido do dono): trabalhar SEM o PC ligado.
--
-- (1) relatorio_pedidos — "gera o mercadológico/documental deste lote" sem clique na tela. Quem consome é a rotina
--     /api/relatorio-fila-cron (Vercel), que chama os geradores com o CRON_SECRET: o segredo nunca sai do servidor.
-- (2) celular_tarefas — fila que o celular (Termux) consulta a cada 5 min. O banco só diz QUAL comando rodar; o que
--     cada comando executa está numa LISTA FECHADA no código do aparelho (scripts/celular-tarefas.mjs). Comando fora
--     da lista é recusado lá — quem escreve na fila não controla o aparelho.
--
-- As duas tabelas são só do servidor: RLS ligada e nenhuma política (anon/authenticated não leem nem escrevem).

create table if not exists public.relatorio_pedidos (
  id            bigint generated always as identity primary key,
  imovel_id     uuid not null references public.imoveis_leilao(id),
  tipo          text not null check (tipo in ('mercado', 'documental', 'ambos')),
  para_user_id  uuid not null references public.perfis(id),
  pedido_por    text not null default 'sessao_claude',
  status        text not null default 'pendente' check (status in ('pendente', 'processando', 'concluido', 'falha')),
  tentativas    int  not null default 0,
  resultado     jsonb,
  erro          text,
  criado_em     timestamptz not null default now(),
  iniciado_em   timestamptz,
  concluido_em  timestamptz
);
create index if not exists relatorio_pedidos_pendentes on public.relatorio_pedidos (criado_em) where status in ('pendente', 'processando');
alter table public.relatorio_pedidos enable row level security;

-- Pega UM pedido (trava contra duas execuções simultâneas da rotina) e retoma o que ficou 'processando' > 15 min.
create or replace function public.relatorio_pedido_pegar()
returns setof public.relatorio_pedidos
language sql
security definer
set search_path = public
as $$
  update public.relatorio_pedidos p
     set status = 'processando', iniciado_em = now(), tentativas = p.tentativas + 1
   where p.id = (
     select id from public.relatorio_pedidos
      where (status = 'pendente' or (status = 'processando' and iniciado_em < now() - interval '15 minutes'))
        and tentativas < 3
      order by criado_em
      limit 1
      for update skip locked)
  returning p.*;
$$;

create table if not exists public.celular_tarefas (
  id            bigint generated always as identity primary key,
  comando       text not null check (comando ~ '^[a-z0-9-]{2,40}$'),
  args          jsonb not null default '{}'::jsonb,
  pedido_por    text not null default 'sessao_claude',
  status        text not null default 'pendente' check (status in ('pendente', 'executando', 'concluida', 'falha', 'recusada')),
  host          text,
  saida         text,
  codigo_saida  int,
  criado_em     timestamptz not null default now(),
  iniciado_em   timestamptz,
  concluido_em  timestamptz
);
create index if not exists celular_tarefas_pendentes on public.celular_tarefas (criado_em) where status in ('pendente', 'executando');
alter table public.celular_tarefas enable row level security;

-- O celular pega UMA tarefa por vez. 'executando' há mais de 2 h = aparelho caiu no meio: volta a ser falha (não
-- reexecuta sozinho — comando pode não ser idempotente; quem pediu decide se pede de novo).
create or replace function public.celular_tarefa_pegar(p_host text)
returns setof public.celular_tarefas
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.celular_tarefas set status = 'falha', concluido_em = now(),
         saida = coalesce(saida, '') || E'\n[sem desfecho em 2 h — aparelho reiniciou ou perdeu a rede]'
   where status = 'executando' and iniciado_em < now() - interval '2 hours';
  return query
  update public.celular_tarefas t
     set status = 'executando', iniciado_em = now(), host = p_host
   where t.id = (
     select id from public.celular_tarefas where status = 'pendente' order by criado_em limit 1 for update skip locked)
  returning t.*;
end $$;

revoke all on function public.relatorio_pedido_pegar() from public, anon, authenticated;
revoke all on function public.celular_tarefa_pegar(text) from public, anon, authenticated;
grant execute on function public.relatorio_pedido_pegar() to service_role;
grant execute on function public.celular_tarefa_pegar(text) to service_role;

comment on table public.relatorio_pedidos is 'Pedidos de relatório sem clique (mercado/documental). Consumidos por /api/relatorio-fila-cron.';
comment on table public.celular_tarefas is 'Fila de comandos do celular (Termux). Só comandos da lista fechada em scripts/celular-tarefas.mjs são executados.';
