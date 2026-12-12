-- Caixa ganha propósito próprio no Bright Data (12/12). Antes usava o 'geral' (150/sem, dividido com os crons
-- de enriquecimento e apuração), esgotado toda semana: o plano B do CSV da Caixa nunca rodava e o acervo
-- congelou desde 29/11. Dentro do teto semanal GLOBAL já existente — não é custo novo, é redistribuição.
-- 27 UFs por passada; teto_dia 30 = no máx. uma passada/dia, 120/sem ≈ 4 passadas.
insert into public.brightdata_reserva (proposito, reserva, teto, teto_dia, isento_teto, descricao)
values ('caixa', 0, 120, 30, false, 'CSV da Caixa (scraper-caixa.js) quando o download direto é barrado pelo Radware (12/12).')
on conflict (proposito) do update set teto = excluded.teto, teto_dia = excluded.teto_dia, descricao = excluded.descricao, atualizado_em = now();
