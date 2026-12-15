-- Quando a IA pediu ao assessorado, no WhatsApp, os documentos pessoais e comprovantes que faltam (dono, 15/12).
-- Serve para não repetir o pedido a cada mensagem (api/_wa-pendencias.js).
alter table public.wa_conversas add column if not exists pendencias_pedidas_em timestamptz;
