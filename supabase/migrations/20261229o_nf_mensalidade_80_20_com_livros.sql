-- Dono, 29/12: a mensalidade libera a revista E os livros, então a divisão chega a 80/20 com os livros por valor com desconto.
-- Mensal 89,90 = revista 54,90 + livros 17,02 + serviço 17,98. Anual 899 = revista 658,80 + livros 60,40 + serviço 179,80.
-- Emissão segue desligada, à espera do aval escrito da contabilidade.
update public.app_config
   set value = jsonb_set(value::jsonb, '{composicoes}', (value::jsonb -> 'composicoes') || jsonb_build_object(
         'plano:top2', (value::jsonb #> '{composicoes,plano:top2}') || '{"revista":54.9,"livro":17.02,"servico":17.98}'::jsonb,
         'plano:top2_anual', (value::jsonb #> '{composicoes,plano:top2_anual}') || '{"revista":658.8,"livro":60.4,"servico":179.8}'::jsonb))::text
 where key = 'nf_emissao';
update public.regra_negocio
   set descricao = descricao || ' Mensalidade (29/12): também 80/20, revista 54,90 + livros inclusos 17,02 + serviço 17,98; anual 658,80 + 60,40 + 179,80. Desconto no treinamento sai do serviço, mínimo R$ 10.'
 where chave = 'revista.mensal' and descricao not like '%livros inclusos 17,02%';
