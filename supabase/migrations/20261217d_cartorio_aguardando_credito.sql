-- 17/12 (dono): crédito sob demanda na ONR. O saldo do convênio fica perto de zero; serviço pago sem saldo para o pedido
-- espera em 'aguardando_credito' (sem prazo para virar erro) e o dono recebe um aviso com quanto comprar.
alter table public.cartorio_servicos drop constraint if exists cartorio_servicos_status_check;
alter table public.cartorio_servicos add constraint cartorio_servicos_status_check check (status in (
  'aguardando_pagamento','pago','aguardando_credito','liberado','protocolado','custas_cobradas','custas_pagas','concluido','cancelado','erro'));
