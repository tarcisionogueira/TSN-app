-- 11/12 (dono): COBRAR DO CLIENTE os serviços de cartório pela ONR — custas repassadas pelo valor exato + honorário BidPro.
-- Tabela aprovada pelo dono em 11/12: visualização R$ 39 · inteiro teor R$ 69 · averbação R$ 290 · registro R$ 690 (1 nota de
-- exigência incluída) · exigência adicional R$ 150. Operação do DONO (arremate de conta admin) = honorário zero e nada é cobrado.
--
-- Fluxo (api/cartorio-servico.js + api/cartorio-servicos-cron.js):
--  · matrícula (visualização / inteiro teor): o cliente paga ANTES (honorário + custo estimado) → o cron faz o pedido na ONR;
--  · registro / averbação: honorário na abertura (o envio à ONR só libera pago) → quando o cartório anexa o boleto no pedido
--    (GetPedidoAC_v4: VLRegistro/Boletos), as custas viram cobrança com o valor exato → pago pelo cliente, o dono paga o boleto.
--  Cada cobrança sai no WhatsApp e pede o comprovante, que é arquivado no fluxo do serviço.

insert into regra_negocio (chave, valor, descricao, aplicada_por, ativo) values
  ('cartorio.honorarios', '{"visualizacao":39,"inteiro_teor":69,"averbacao":290,"registro":690,"exigencia_extra":150}'::jsonb,
   'Honorário BidPro por serviço de cartório pela ONR (custas repassadas à parte, pelo valor exato). Aprovado pelo dono em 11/12.',
   array['cartorio_preco'], true),
  ('cartorio.custo_estimado', '{"visualizacao":35,"inteiro_teor":100}'::jsonb,
   'Custo ONR+cartório estimado das matrículas, cobrado junto com o honorário ANTES do pedido (o real vem no retorno da ONR; a diferença fica como crédito).',
   array['cartorio_preco'], true),
  ('cartorio.operacao_do_dono_isenta', '{"ativo":true}'::jsonb,
   'Arremate do próprio dono (conta admin): sem honorário e sem cobrança — o custo sai direto do convênio.',
   array['cartorio_preco'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

-- Avaliador ÚNICO do preço (a tela e o servidor perguntam aqui; nada de valor vindo do navegador).
create or replace function public.cartorio_preco(p_tipo text, p_arrematado_id uuid)
-- SECURITY INVOKER de propósito: só lê preço (regra_negocio sob RLS para quem não é servidor) — nada a esconder.
returns jsonb language plpgsql stable security invoker set search_path = public as $$
declare
  v_hon jsonb; v_est jsonb; v_isenta boolean; v_dono boolean; v_honorario numeric; v_custo numeric;
begin
  if p_tipo not in ('visualizacao', 'inteiro_teor', 'averbacao', 'registro', 'exigencia_extra') then
    raise exception 'tipo de serviço de cartório inválido: %', p_tipo;
  end if;
  select valor into v_hon from regra_negocio where chave = 'cartorio.honorarios' and ativo;
  select valor into v_est from regra_negocio where chave = 'cartorio.custo_estimado' and ativo;
  select coalesce((valor->>'ativo')::boolean, false) into v_isenta from regra_negocio where chave = 'cartorio.operacao_do_dono_isenta' and ativo;
  if v_hon is null then raise exception 'regra cartorio.honorarios ausente ou inativa'; end if;
  select coalesce(p.role = 'admin', false) into v_dono
    from arrematados a join perfis p on p.id = a.user_id where a.id = p_arrematado_id;
  v_dono := coalesce(v_dono, false) and coalesce(v_isenta, false);
  v_honorario := case when v_dono then 0 else coalesce((v_hon->>p_tipo)::numeric, 0) end;
  v_custo := case when p_tipo in ('visualizacao', 'inteiro_teor') then coalesce((v_est->>p_tipo)::numeric, 0) else 0 end;
  return jsonb_build_object('tipo', p_tipo, 'isento', v_dono, 'honorario', v_honorario, 'custo_estimado', v_custo,
    'total_agora', case when v_dono then 0 else v_honorario + v_custo end);
end $$;

create table if not exists public.cartorio_servicos (
  id bigserial primary key,
  arrematado_id uuid references arrematados(id) on delete set null,
  imovel_id uuid,
  cliente_id uuid references auth.users(id) on delete set null,
  tipo text not null check (tipo in ('visualizacao', 'inteiro_teor', 'averbacao', 'registro')),
  id_tipo_servico int,                 -- registro/averbação: operação do e-Protocolo (1,2,4,5,6,7,14)
  isento boolean not null default false,
  honorario numeric(12,2) not null default 0,
  custo_estimado numeric(12,2) not null default 0,
  custo_real numeric(12,2),            -- o que a ONR/cartório cobrou de fato
  status text not null default 'aguardando_pagamento' check (status in (
    'aguardando_pagamento',  -- cobrança inicial (honorário [+ custo estimado]) em aberto
    'pago',                  -- matrícula paga, aguardando o pedido à ONR (cron)
    'liberado',              -- registro/averbação: honorário pago (ou isento), pode protocolar
    'protocolado',           -- enviado à ONR, aguardando o boleto do cartório
    'custas_cobradas',       -- boleto do cartório saiu; cobrança das custas em aberto com o cliente
    'custas_pagas',          -- cliente pagou as custas; falta o dono pagar o boleto da ONR
    'concluido', 'cancelado', 'erro')),
  parametros jsonb not null default '{}'::jsonb,  -- matrícula: id_cartorio, cartorio_nome, cidade, uf, matricula, finalidade
  onr_matricula_id bigint references onr_matriculas_leitura(id) on delete set null,
  onr_protocolo_id uuid references onr_protocolos(id) on delete set null,
  cobranca_id uuid references cobrancas_avulsas(id) on delete set null,        -- cobrança inicial
  cobranca_custas_id uuid references cobrancas_avulsas(id) on delete set null, -- custas do cartório
  custas_valor numeric(12,2),
  boleto_url text,
  pago_em timestamptz, custas_pagas_em timestamptz, onr_pago_em timestamptz,
  comprovantes uuid[] not null default '{}',     -- imovel_anexos dos comprovantes (cliente e ONR)
  wa_envios int not null default 0, wa_ultimo_em timestamptz, wa_motivo text,
  erro text,
  criado_por uuid references auth.users(id) on delete set null,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists cartorio_servicos_arrematado_idx on public.cartorio_servicos (arrematado_id);
create index if not exists cartorio_servicos_status_idx on public.cartorio_servicos (status) where status not in ('concluido', 'cancelado');
create index if not exists cartorio_servicos_cliente_idx on public.cartorio_servicos (cliente_id);
alter table public.cartorio_servicos enable row level security; -- só o servidor (service role) lê e grava
