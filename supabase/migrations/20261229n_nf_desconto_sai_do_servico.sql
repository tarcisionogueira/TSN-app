-- Dono, 29/12: no preço negociado do treinamento, o desconto sai do sistema/serviço (mínimo R$ 10) e não dos livros. Com 497:
-- serviço 10,00, revista 347,30, livros 139,70. Regra em api/_nf-regras.js. Emissão segue desligada, à espera do aval escrito da contabilidade.
update public.app_config
   set value = jsonb_set(value::jsonb, '{composicoes,curso:76a935f1-6a1c-4d87-bc20-33b1699db330,piso_servico}', '10'::jsonb)::text
 where key = 'nf_emissao' and value::jsonb #> '{composicoes,curso:76a935f1-6a1c-4d87-bc20-33b1699db330}' is not null;
