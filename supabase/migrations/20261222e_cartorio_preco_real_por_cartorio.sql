-- 22/12 (dono): a estimativa das custas da matrícula era um valor FIXO por tipo (regra cartorio.custo_estimado:
-- R$ 35 a visualização, em qualquer cartório). No 2º RI de Feira de Santana a visualização custa R$ 39,58: o boleto
-- de crédito saiu curto, a ONR recusou com 2112 "Saldo Insuficiente" de hora em hora e o pedido nunca saiu.
--
-- A ONR não informa o preço na listagem de cartórios; ela devolve o ValorTotal em cada pedido feito. Então o preço
-- real é APRENDIDO: o último valor pago por (cartório, tipo), vindo de dois lugares:
--   1) onr_matriculas_leitura.valor_total — todo pedido feito pelo Web Service (cron ou admin) já grava ali;
--   2) cartorio_preco_onr — preço visto fora do WS (painel do ri digital, pedido pela conta pessoal), gravado à mão.
-- Sem histórico do cartório, vale a estimativa fixa da regra (o comportamento antigo).

create table if not exists public.cartorio_preco_onr (
  id_cartorio integer not null,
  tipo text not null check (tipo in ('visualizacao', 'inteiro_teor')),
  valor numeric(10,2) not null check (valor > 0),
  fonte text not null,
  visto_em timestamptz not null default now(),
  primary key (id_cartorio, tipo)
);
alter table public.cartorio_preco_onr enable row level security;
-- Sem política: só o servidor (service role) lê e grava.
comment on table public.cartorio_preco_onr is
  'Preço real da ONR por cartório visto FORA do Web Service (painel). O que o WS cobra já fica em onr_matriculas_leitura.';

create or replace function public.cartorio_custo_onr(p_id_cartorio integer, p_tipo text)
returns numeric
language sql
stable
set search_path to 'public'
as $$
  -- Último preço real conhecido do cartório para o tipo; null = nunca pedido (usa a estimativa fixa).
  select valor from (
    select l.valor_total as valor, l.criado_em as em
      from onr_matriculas_leitura l
     where l.id_cartorio = p_id_cartorio
       and l.modalidade = p_tipo
       and l.valor_total > 0
    union all
    select p.valor, p.visto_em
      from cartorio_preco_onr p
     where p.id_cartorio = p_id_cartorio and p.tipo = p_tipo
  ) x
  order by em desc
  limit 1
$$;
-- SECURITY INVOKER: quem chama sem service role não enxerga cartorio_preco_onr (RLS sem política).

insert into public.cartorio_preco_onr (id_cartorio, tipo, valor, fonte, visto_em)
values (5335, 'visualizacao', 39.58, 'painel ri digital, pedido 85308 (matrícula 47708), 22/12/2026', '2026-12-22 21:26:00+00')
on conflict (id_cartorio, tipo) do update
  set valor = excluded.valor, fonte = excluded.fonte, visto_em = excluded.visto_em;
