-- O código da condição de campanha mora no EVENTO (11/12): o remarketing do lançamento e as mensagens do grupo
-- montam o link do curso com `?oferta=<código>`, e só por esse link vale o preço de campanha (ver
-- 20261211_oferta_de_campanha_por_codigo.sql). Vazio = link sem código = preço cheio.
alter table public.eventos_live add column if not exists oferta_codigo text
  check (oferta_codigo is null or oferta_codigo ~ '^[A-Z0-9-]{3,40}$');
