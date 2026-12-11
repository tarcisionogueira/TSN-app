-- MATRÍCULA DE LEITURA (10/12, pedido do dono): antes de arrematar, a equipe pede a matrícula
-- atualizada pela ONR (matrícula online, VisualizarMatricula_v2) para mandar ao jurídico.
-- Em leilão é comum a matrícula do edital ter meses ou anos; a tela avisa quando a que temos
-- passou do prazo (app_config.matricula_prazo_dias, começa em 90).
--
-- 1) imovel_anexos.data_documento — data de EMISSÃO da certidão/documento. Sem ela, "a matrícula
--    está velha?" não tem resposta: `criado_em` é quando subiu para o sistema, não quando o
--    cartório emitiu (usar um no lugar do outro seria a forma nº 10). Nula = "data não informada",
--    e a tela diz isso em vez de presumir que está em dia.
alter table public.imovel_anexos add column if not exists data_documento date;

-- 2) Histórico dos pedidos de matrícula online. Quem grava é o servidor (service key, /api/onr-matricula);
--    a equipe só lê. O link da ONR vale 24 h a partir da 1ª visualização; reabrir gera link novo sem cobrar.
create table if not exists public.onr_matriculas_leitura (
  id            bigserial primary key,
  imovel_id     uuid references public.imoveis_leilao(id) on delete set null,
  arrematado_id uuid references public.arrematados(id) on delete set null,
  id_cartorio   integer not null,
  cartorio_nome text,
  cidade        text,
  uf            text,
  matricula     text not null,
  id_pedido     integer,
  protocolo     text,
  valor_total   numeric(12,2),
  url           text,
  validade_ate  timestamptz,
  ambiente      text not null,
  pedido_por    uuid references auth.users(id),
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists onr_matriculas_leitura_imovel on public.onr_matriculas_leitura (imovel_id, criado_em desc);

alter table public.onr_matriculas_leitura enable row level security;
create policy onr_matriculas_leitura_equipe_le on public.onr_matriculas_leitura
  for select to authenticated using (public.eh_equipe());

-- 3) Prazo a partir do qual a matrícula é "desatualizada" (dias). Configurável sem deploy.
insert into public.app_config (key, value, updated_at)
values ('matricula_prazo_dias', '90', now())
on conflict (key) do nothing;
