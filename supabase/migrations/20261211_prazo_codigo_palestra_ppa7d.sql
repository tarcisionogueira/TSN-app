-- Prazo do código da campanha (dono, 11/12): PALESTRA-PPA7D vale até 15/12/2026 às 23h59 (horário de Brasília).
-- Depois disso o link com o código cobra o preço cheio (R$ 997) — produto_oferta_campanha_preco exige now() < fecha_em.
update public.produto_oferta_campanha
   set fecha_em = '2026-12-16 00:00:00-03'
 where codigo = 'PALESTRA-PPA7D';
