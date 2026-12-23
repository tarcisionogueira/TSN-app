-- Nota de serviço do PPA7D: descrição igual ao que o dono definiu em 23/12 (treinamento gravado + 1 ano de sistema).
-- "Com acompanhamento" descrevia algo que o curso não entrega. Valores da composição não mudam (498,50 + 139,70 + 358,80).
update public.app_config
   set value = jsonb_set(
         value::jsonb,
         '{composicoes,curso:76a935f1-6a1c-4d87-bc20-33b1699db330,descricao}',
         to_jsonb('Treinamento Pronto para Arrematar em 7 Dias, em aulas gravadas, com 1 ano de acesso ao sistema BidPro'::text),
         false)::text
 where key = 'nf_emissao';
