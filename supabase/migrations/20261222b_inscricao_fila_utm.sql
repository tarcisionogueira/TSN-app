-- #671 (22/12): a fila de inscrição não guardava a origem; o reenvio carimbava utm_medium=fila e o lead vindo de
-- anúncio de WhatsApp (ctwa) perdia a atribuição. O reenvio passa a usar esta coluna quando existe.
alter table public.inscricao_fila add column if not exists utm jsonb;
