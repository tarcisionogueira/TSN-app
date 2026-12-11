-- DESPEDIDA POR SILÊNCIO (11/12, dono): a IA encerra a conversa com uma mensagem de "estamos sempre disponíveis,
-- é só chamar" e o chamado vai para finalizado. `despedida_em` evita repetir; a pessoa escrever de novo reabre
-- (novo chamado pelo wa_espelhar_no_chamado) e uma nova despedida pode acontecer depois.
alter table public.wa_conversas add column if not exists despedida_em timestamptz;
