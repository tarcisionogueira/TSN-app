-- Prazo do código da campanha, revisto (dono, 11/12): o link com desconto vale para o dono e o Romualdo abordarem e
-- para quem esteve na palestra de 15/12 por 7 dias — um código só, até 22/12/2026 às 23h59 (Brasília).
-- Substitui o prazo de 15/12 23h59 de 20261211_prazo_codigo_palestra_ppa7d.sql.
update public.produto_oferta_campanha
   set fecha_em = '2026-12-23 00:00:00-03'
 where codigo = 'PALESTRA-PPA7D';
