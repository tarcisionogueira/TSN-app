-- 30/12 (dono): Pix da cobrança avulsa pela chave fixa do Asaas (sem taxa). Cada linha é UM QR Code estático criado
-- na API do Asaas para uma cobrança. O pagamento volta com `pixQrCodeId` = qr_code_id, então a baixa não depende do
-- valor. A conferência só existe enquanto há checkout aberto (conferir_ate); depois dela quem dá baixa é o webhook.
create table if not exists public.pix_asaas_pedidos (
  id uuid primary key default gen_random_uuid(),
  cobranca_avulsa_id uuid not null references public.cobrancas_avulsas(id),
  qr_code_id text not null unique,
  copia_e_cola text not null,
  valor numeric(12,2) not null check (valor > 0),
  expira_em timestamptz not null,
  conferir_ate timestamptz not null,
  consultado_em timestamptz,
  consultas integer not null default 0,
  gateway_payment_id text,
  pago_em timestamptz,
  criado_em timestamptz not null default now()
);
create index if not exists pix_asaas_pedidos_cobranca on public.pix_asaas_pedidos (cobranca_avulsa_id, criado_em desc);
-- Só o servidor (service key) lê e escreve: RLS ligada, sem política.
alter table public.pix_asaas_pedidos enable row level security;
