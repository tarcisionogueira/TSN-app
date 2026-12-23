-- RASTREABILIDADE DO PIX (23/12, dono): quem pagou, quem recebeu e qual é a prova.
-- O Mercado Pago só entrega o banco de quem paga (hide_payer_information) e o código único do Pix (E2E). O nome vem do outro
-- lado: extrato do Inter (automático, conciliacao-sync-cron) ou comprovante do Asaas (a chave de API não lê transferências).
-- Dados de pessoa ficam SÓ no banco: este repositório é público.
create table if not exists public.pix_rastro (
  chave text primary key,                 -- '<fonte>:<id na fonte>'
  e2e text,
  em timestamptz not null,
  valor numeric(14,2) not null,
  pagador_nome text, pagador_doc text, pagador_banco text,
  recebedor_nome text, recebedor_doc text, recebedor_banco text,
  fonte text not null check (fonte in ('inter_extrato', 'asaas_comprovante', 'manual')),
  prova text,                             -- link ou identificador do comprovante
  bruto jsonb,
  criado_em timestamptz not null default now()
);
create index if not exists pix_rastro_e2e on public.pix_rastro (e2e);
create index if not exists pix_rastro_em on public.pix_rastro (em);
alter table public.pix_rastro enable row level security;
create policy pix_rastro_admin_le on public.pix_rastro for select to authenticated using (public.is_admin());
comment on table public.pix_rastro is 'Pagador e recebedor de cada Pix, com a prova. Alimentada pelo extrato do Inter e por comprovantes do Asaas.';

-- Um Pix por linha, com a natureza deduzida. security_invoker: vale a RLS de quem consulta.
create or replace view public.pix_rastreio with (security_invoker = true) as
with mp as (
  select m.mp_payment_id, coalesce((m.dados_mp->>'date_approved')::timestamptz, m.criado_em) as em, m.valor,
         case when m.dados_mp->'transaction_details'->>'transaction_id' like 'PIXE%'
              then substr(m.dados_mp->'transaction_details'->>'transaction_id', 4) end as e2e,
         m.dados_mp->'point_of_interaction'->'transaction_data'->'bank_info'->'payer'->>'long_name' as banco,
         m.origem, m.dados_mp->>'collector_id' is null as saida
    from mp_pagamentos m where m.metodo = 'pix' and m.status = 'approved'
), casado as (
  select mp.*, r.chave, r.pagador_nome, r.pagador_doc, r.recebedor_nome, r.fonte, r.prova, i.chave_origem as inter_id
    from mp
    left join lateral (select * from pix_rastro x where x.e2e = mp.e2e order by x.criado_em limit 1) r on true
    -- sem E2E do outro lado: saída do Inter para a própria empresa, mesmo valor e mesmo dia
    left join lateral (select l.chave_origem from conciliacao_lancamento l
       where r.chave is null and not mp.saida and l.banco = 'Banco Inter' and l.direcao = 'saida' and l.valor_bruto = mp.valor
         and l.data = (mp.em at time zone 'America/Sao_Paulo')::date and l.descricao ilike '%nogueira empreendimentos%' limit 1) i on true
), linhas as (
  select em, valor, e2e,
         case when saida then 'Nogueira Empreendimentos' else coalesce(pagador_nome, case when inter_id is not null then 'Nogueira Empreendimentos' end) end as pagador,
         pagador_doc, case when saida then 'Mercado Pago' else banco end as pagador_banco,
         case when saida then banco else 'Nogueira Empreendimentos' end as recebedor,
         case when not saida then 'Mercado Pago' end as recebedor_banco,
         case when chave is not null then fonte when inter_id is not null then 'inter_valor_e_dia' when saida then 'mercado_pago' end as como_sabemos,
         coalesce(prova, inter_id, 'mercado_pago:' || mp_payment_id) as prova, origem
    from casado
  union all
  select r.em, r.valor, r.e2e, r.pagador_nome, r.pagador_doc, r.pagador_banco, r.recebedor_nome, r.recebedor_banco, r.fonte, r.prova, null
    from pix_rastro r where not exists (select 1 from casado c where c.e2e = r.e2e or 'inter:' || c.inter_id = r.chave)
)
select l.*, case
    when l.pagador is null then 'pagador nao identificado'
    when l.pagador ilike '%nogueira empreend%' and l.recebedor ilike '%nogueira empreend%' then 'transferencia entre contas proprias'
    when l.pagador ilike '%nogueira empreend%' then 'saida'
    else 'entrada de terceiro' end as natureza
  from linhas l;
comment on view public.pix_rastreio is 'Pagador, recebedor, código E2E e prova de cada Pix. Quem não deu para identificar aparece como tal, nunca some.';
