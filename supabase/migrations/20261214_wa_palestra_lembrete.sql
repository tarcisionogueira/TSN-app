-- 14/12 (dono): lembrete da palestra pelo WhatsApp, só dentro da janela gratuita de 24 h. Marca POR LANÇAMENTO
-- (guarda a campanha), para a mesma conversa receber um lembrete por palestra e nunca dois.
alter table public.wa_conversas add column if not exists palestra_lembrete_wa text;
alter table public.wa_conversas add column if not exists palestra_lembrete_wa_em timestamptz;
