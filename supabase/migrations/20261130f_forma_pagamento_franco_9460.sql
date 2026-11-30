-- #543 (30/11): conferido no edital do Banco Inter (item 7.1: à vista ou financiado pelo vendedor, 30% + 24 a 240x)
-- e na página do lote. O coletor da Franco gravava 'a_vista' fixo (corrigido no mesmo commit).
update public.imoveis_leilao set forma_pagamento = 'financiado', tipo = 'casa'
 where id = '5bdfbc16-5d62-4b9d-a43b-67f840cf2374' and forma_pagamento = 'a_vista';
