-- DOSSIÊ DE ARREMATAÇÃO (08/12, PPA7D). Especificação: documento "Dossiê de Arrematação — PPA7D".
--
-- Parte 1 (perfil de operação) = o PRÓPRIO perfil de investidor: grava em `perfis`, sem tabela paralela,
-- para a IA usar nas buscas e notificações. Os campos que o perfil ainda não tinha entram como colunas
-- novas; os antigos que a IA já lê (`faixa_capital`, `forma_pagamento`) passam a ser DERIVADOS dos
-- novos por gatilho — uma regra em um lugar só, valha a gravação de onde vier.
-- Partes 2 a 6 = `dossie_arrematacao`, uma linha por aluno, ligada ao imóvel escolhido.

-- ── 1. Perfil de investidor: campos da Parte 1 ─────────────────────────────────────────────────────
alter table public.perfis
  add column if not exists capital_disponivel numeric,        -- R$ na mão para aportar (não é patrimônio)
  add column if not exists capacidade_mensal  numeric,        -- R$/mês para parcelas durante a operação
  add column if not exists tipos_imovel       text[],         -- apartamento, casa, terreno, comercial, galpao, area
  add column if not exists valor_compra_min   numeric,
  add column if not exists valor_compra_max   numeric,
  add column if not exists formas_pagamento   text[],         -- a_vista, financiado, parcelado_judicial
  add column if not exists margem_minima      numeric;        -- % de lucro líquido (sugerido 30)

-- Derivação: o que a IA já lê continua coerente com o que o aluno digitou no Dossiê.
create or replace function public.perfis_derivar_investidor()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.capital_disponivel is distinct from old.capital_disponivel and new.capital_disponivel is not null then
    new.faixa_capital := case
      when new.capital_disponivel <= 50000 then 'ate_50k'
      when new.capital_disponivel <= 150000 then '50_150k'
      when new.capital_disponivel <= 400000 then '150_400k'
      when new.capital_disponivel <= 1000000 then '400k_1mi'
      else 'acima_1mi' end;
  end if;
  if new.formas_pagamento is distinct from old.formas_pagamento and coalesce(array_length(new.formas_pagamento, 1), 0) > 0 then
    new.forma_pagamento := case
      when 'a_vista' = any (new.formas_pagamento) then 'a_vista'
      when 'financiado' = any (new.formas_pagamento) then 'financiado'
      else 'avaliando' end;
  end if;
  return new;
end $$;

create trigger trg_perfis_derivar_investidor
  before update on public.perfis
  for each row execute function public.perfis_derivar_investidor();

-- ── 2. Partes 2 a 6 ────────────────────────────────────────────────────────────────────────────────
create table if not exists public.dossie_arrematacao (
  user_id       uuid primary key references auth.users(id) on delete cascade,
  imovel_id     uuid,                                   -- o imóvel escolhido na Parte 2
  partes        jsonb not null default '{}'::jsonb,     -- {"p2": {...}, "p3": {...}, ...}
  progresso     jsonb not null default '{}'::jsonb,     -- {"p1": 60, "p2": 0, ...} (% por parte, para o cartão e lembretes)
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table public.dossie_arrematacao enable row level security;

create policy "aluno le o proprio, equipe le tudo" on public.dossie_arrematacao
  for select using ((select auth.uid()) = user_id or public.eh_equipe());
create policy "aluno cria o proprio" on public.dossie_arrematacao
  for insert with check ((select auth.uid()) = user_id);
create policy "aluno altera o proprio" on public.dossie_arrematacao
  for update using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- ── 3. Qual curso tem Dossiê (dado, não código) ────────────────────────────────────────────────────
alter table public.cursos_admin add column if not exists tem_dossie boolean not null default false;
update public.cursos_admin set tem_dossie = true where id = '76a935f1-6a1c-4d87-bc20-33b1699db330';
