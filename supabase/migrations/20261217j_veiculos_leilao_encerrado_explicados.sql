-- 17/12 manhã: fontes que zeraram porque o leilão aconteceu em 16/12 (conferido em veiculos_leilao: todos os ativos
-- com data_leilao até 16/12). O site não tem lote aberto; os ativos saem pela data. COMPREI fica FORA de propósito:
-- foi um HTTP 500 isolado da API (519 ativos intactos) e, se repetir amanhã, tem que aparecer.
insert into public.fonte_regressao_explicada (fonte, motivo, explicacao, explicado_ate) values
 ('BARRETOLEIL_VEICULOS','zerou','Leilão de 16/12 encerrado: os 95 veículos ativos tinham data até 16/12 e o catálogo foi lido inteiro sem lote aberto.','2026-12-24'),
 ('JINKINGSLEILOES_VEICULOS','zerou','Leilão de 16/12 encerrado: catálogo lido inteiro, nenhum veículo em aberto.','2026-12-24'),
 ('KWARA','zerou','0 eventos no catálogo depois do leilão; fonte pequena (5 lotes).','2026-12-24')
on conflict (fonte) do update set motivo=excluded.motivo, explicacao=excluded.explicacao, explicado_em=now(), explicado_ate=excluded.explicado_ate;
