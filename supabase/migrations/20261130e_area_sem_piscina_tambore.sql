-- #543 (30/11): cache de leitura gravou a área da matrícula COM a piscina (776,43 = 710,43 residência + 66 piscina).
-- O código passou a usar só a edificação (cc29fb31); este ajuste corrige o que já estava no cache de um imóvel.
update public.doc_extracoes
   set campos = jsonb_set(campos, '{matricula,areaPrivativaM2}', '710.43'::jsonb), atualizado_em = now()
 where imovel_id = '5bdfbc16-5d62-4b9d-a43b-67f840cf2374'
   and (campos->'matricula'->>'areaPrivativaM2')::numeric = 776.43;
update public.doc_extracoes
   set campos = jsonb_set(campos, '{matricula,areaPrivativaM2}', '710.43'::jsonb), atualizado_em = now()
 where chave = 'h:86d289a566aeb40ef2c7ec64ed96c234'
   and (campos->'matricula'->>'areaPrivativaM2')::numeric = 776.43;
update public.imoveis_leilao set area_m2 = 710.43
 where id = '5bdfbc16-5d62-4b9d-a43b-67f840cf2374' and area_m2 is distinct from 710.43;
