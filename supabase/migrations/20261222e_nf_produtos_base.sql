-- 22/12: produtos do livro e da revista cadastrados no Base (pedido do dono), unidade UN, origem 0.
-- NCM pesquisado (4901.99.00 livro; 4902.90.00 periódico) e a confirmar com o contador em 23/12;
-- cClassTrib e CFOP ficam nulos até a resposta dele. Emissão continua desligada (só grava com ativo=false).
update public.app_config
   set value = jsonb_set(jsonb_set(jsonb_set(jsonb_set(value::jsonb,
         '{publicacoes,livro,base_produto_id}', '129807717'),
         '{publicacoes,livro,ncm}', '"49019900"'),
         '{publicacoes,revista,base_produto_id}', '129807718'),
         '{publicacoes,revista,ncm}', '"49029000"')::text
 where key = 'nf_emissao' and (value::jsonb)->>'ativo' = 'false';
