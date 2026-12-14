-- #653 item 3 (14/12): a devolução das mensagens "abandonadas" (processando há > 15 min) usava criado_em, a hora em que
-- a mensagem CHEGOU. Mensagem antiga reivindicada agora (a que esperou atendente 30 min e a IA retoma, ou fila atrasada)
-- era devolvida à fila por outra rodada enquanto ainda estava sendo respondida → resposta dupla. Hora da reivindicação:
alter table public.wa_mensagens add column if not exists resposta_pega_em timestamptz;
