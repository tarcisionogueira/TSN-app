-- 17/12 (revisão noturna): fontes da fonte_regressao_pendente() investigadas, todas com causa conhecida.
-- Mesmo upsert do CLAUDE.md; mudou o motivo ou venceu o prazo, a fonte volta sozinha para a lista.
insert into public.fonte_regressao_explicada (fonte, motivo, explicacao, explicado_ate) values
 ('CURIAULEIL','zerou','Home lida por pg_net em 16/12: bloco de leilões vazio, nenhum leilão aberto no site. Zero legítimo.','2026-12-31'),
 ('EMILIOMATOS','regressao','68 ativos: 38 com praça entre 08 e 14/12 (já passou, saem pela retenção de 15 dias) e 30 futuros, que batem com os ~36 que o site lista. Queda de fim de leilão, parser íntegro.','2026-12-31'),
 ('TORRES3_VEICULOS','zerou','Rede Soleon: catálogo de veículos não abre desde 14/12, mesmo bloqueio anti-bot das outras fontes Soleon (#723). Não contornar.','2026-12-24'),
 ('SCHEIDLEIL_VEICULOS','zerou','Scraper leu o catálogo inteiro: nenhum veículo em aberto no site.','2026-12-24'),
 ('SILVANI','zerou','MSIS respondeu 200 com 0 eventos no catálogo: leiloeira sem leilão aberto. Fonte pequena (piso 4).','2026-12-24'),
 ('ALBERTOMACEDOLEILOES','regressao','26 contra piso 32: 2 lotes sumiram do site e 1 gêmeo. Oscilação de fim de leilão.','2026-12-24'),
 ('SIMONLEILOES','regressao','16 contra piso 18, coleta ok. Oscilação pequena.','2026-12-24'),
 ('SAMPAIOLEILOES_VEICULOS','regressao','Coleta ok com 1 veículo: estoque do leiloeiro baixo.','2026-12-24'),
 ('CASADOLEILAO','regressao','5 lotes saíram por praça vencida nos últimos 10 dias. Fim de leilão.','2026-12-24'),
 ('DILSONMOREIRA','regressao','Loja Superbid (opened) mostra só 2 imóveis. Os ativos antigos com data futura não são varridos (salvos < SWEEP_MIN) e saem pela data — ver pendência da varredura de fontes pequenas.','2026-12-24'),
 ('JMFLEILOES','regressao','3 saídas legítimas (praça vencida, gêmeo, 2ª praça em outro anúncio). Fim de leilão.','2026-12-24'),
 ('SBL_BALBO','regressao','14 lotes saíram como duplicata do portal Superbid (o portal já traz); os 3 restantes recusados (memória #238).','2026-12-24'),
 ('RZLEILOES_VEICULOS','regressao','Coleta ok com 3 veículos: estoque baixo.','2026-12-24'),
 ('ZAMPIERILEILAO_VEICULOS','regressao','Coleta ok com 2 veículos: estoque baixo.','2026-12-24'),
 ('LARAFORSTER','regressao','Nada novo a ler; 2 ativos seguem. Fonte pequena (piso 4).','2026-12-24'),
 ('FEDERALLEIL','regressao','Nada novo a ler. Fonte pequena (piso 3).','2026-12-24'),
 ('BALDISSERALEILOES_VEICULOS','regressao','1 listado, já vencido: nenhum veículo vigente.','2026-12-24'),
 ('BRAMELEILOES','regressao','1 praça vencida e 1 sumiu do site. Fim de leilão.','2026-12-24')
on conflict (fonte) do update set motivo=excluded.motivo, explicacao=excluded.explicacao, explicado_em=now(), explicado_ate=excluded.explicado_ate;
