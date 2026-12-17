-- 17/12: invariante estado_fora_do_padrao (56 ativos sem UF).
-- ACHADO: 53 deles têm latitude/longitude = (0, 0) com geocod_nivel = 'falhou' — é o marcador de falha, não
-- posição. "Tem coordenada" contava esse zero (forma nº 10); deduzir UF por ele seria inventar. Por isso a UF
-- abaixo vem do TEXTO do anúncio, e só quando a pista bate com o estado onde o leiloeiro atua.

-- 1) UF (e cidade, quando o texto diz qual) com evidência no anúncio
update public.imoveis_leilao set estado = 'DF', cidade = 'Brasília'
 where id in ('af7b3ea9-b627-4b4f-8b45-80a791cb506e','ab60b1ec-d10f-4fab-b184-eba29b71621e','5cce38b3-f05e-475d-baff-ea4da44e1649')
   and estado is null; -- "SAMAMBAIA QN 502, CONJ. 20": endereçamento de Brasília
update public.imoveis_leilao set estado = 'MG', cidade = 'Uberlândia'
 where id = '0a507164-4146-41e6-8133-cc6f8861e9ec' and estado is null; -- texto: "Urbelandia/MG"
update public.imoveis_leilao set estado = 'MG'
 where id = '6137a79f-b6e7-450b-9c6d-5375ee5c1280' and estado is null; -- VIANNALEILOES: 28 de 28 lotes em MG
update public.imoveis_leilao set estado = 'RJ', cidade = 'Rio de Janeiro'
 where id in ('34f5be9f-4b22-4961-9101-1582c213e779','4b915b13-1756-4428-b907-f59b09ab7536') and estado is null;
 -- "Freguesia de Campo Grande ... PAL" e "Av. Henrique Valadares" (Centro do Rio); leiloeiros do RJ
update public.imoveis_leilao set estado = 'RJ'
 where id in ('6f2877ee-5a89-4fc6-8794-da9930b5c45b','7965d644-e0db-428a-9691-9e096b0d3502') and estado is null; -- texto "/RJ"; SCHULMANN 111 de 112 no RJ
update public.imoveis_leilao set estado = 'RS', cidade = 'São Leopoldo'
 where id = 'ea7b599d-03f7-42b2-a6ad-8f1002ec2551' and estado is null; -- "BAIRRO FEITORIA EM SÃO LEOPOLDO"
update public.imoveis_leilao set estado = 'RS', cidade = 'Rio Grande'
 where id = 'b1d6063f-49ca-4b47-9c01-4864497894a7' and estado is null; -- "PRAIA DO CASSINO"
update public.imoveis_leilao set estado = 'RS'
 where id in ('60cf215c-37f3-4cb0-8182-faec74023cc8','ec70b710-370b-4dc3-a652-0489e03260b2','45fa6687-f3a2-4403-8e98-5f41256cbee6')
   and estado is null; -- SZORTYKA 26/26, BARTMANN 10/10, REGIONALLEIL 32/32 no RS
update public.imoveis_leilao set estado = 'SP'
 where id in ('a77c2157-e875-4bf8-b803-220eade5c64d','b41a48ba-5680-411f-b87b-e0be48aae00d') and estado is null;
 -- SUBLIME (106 lotes em SP) com cidade Santo André / São Carlos, que existem em SP

-- 2) Não é imóvel: 2 lotes de cadeiras, MacBook, VW Gol
update public.imoveis_leilao set ativo = false, suprimido_motivo = 'nao_imovel'
 where id in ('4f886a16-d41b-4812-975e-9fb6a1e55652','2a1188cb-9d3a-4c87-b0bc-b28b3dccd2b9',
              '070094fb-c7cb-4af5-9632-52e5f093e6ae','9f3931e9-908b-4c08-9538-70a136c79ca6');

-- 3) Sem pista de localização no anúncio: explicado por 30 dias em vez de chutar
insert into public.qa_invariante_explicada (chave, imovel_id, explicacao, explicado_ate)
select 'estado_fora_do_padrao', id,
       'Anúncio sem cidade/UF no texto e geocodificação falhou (coordenada 0,0). Inventar UF seria pior (17/12).',
       current_date + 30
  from public.imoveis_leilao
 where ativo and estado is null
on conflict (chave, imovel_id) do update set explicacao = excluded.explicacao, explicado_em = now(), explicado_ate = excluded.explicado_ate;
-- (renova explicação vencida: 3 lotes tinham a de 30 dias atrás e o "do nothing" os deixava no alarme)
