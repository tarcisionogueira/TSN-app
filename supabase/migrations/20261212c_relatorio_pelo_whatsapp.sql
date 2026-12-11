-- Fase 2 do assessor pelo WhatsApp (12/12, dono): o cliente pede o relatório de um imóvel na conversa e recebe o
-- resultado ali. O pedido entra na MESMA fila do "relatório sem clique" (relatorio_pedidos); estas colunas dizem
-- para onde devolver, qual cota foi consumida (para estornar se falhar) e se a entrega saiu.
alter table public.relatorio_pedidos
  add column if not exists wa_telefone text,
  add column if not exists cota jsonb,
  add column if not exists entregue_em timestamptz,
  add column if not exists entrega_erro text;
create index if not exists relatorio_pedidos_wa_idx on public.relatorio_pedidos (para_user_id, imovel_id) where wa_telefone is not null;
comment on column public.relatorio_pedidos.wa_telefone is 'pedido feito pelo WhatsApp: o resultado volta para este número';
