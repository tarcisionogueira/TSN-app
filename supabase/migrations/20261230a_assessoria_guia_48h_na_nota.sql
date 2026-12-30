-- GUIA DAS 48 HORAS NA ASSESSORIA (30/12, dono: "pode incluir o guia de 48h"). O acesso já existia (ebook_tem_acesso); aqui entra na divisão da nota:
-- livros 139,70 + guia 197,00 = 336,70 e revista 658,80; o saldo é serviço. A emissão segue desligada (nf_emissao.ativo não é tocado).
update public.app_config
   set value = jsonb_set(value::jsonb, '{composicoes,plano:assessorado}', (value::jsonb #> '{composicoes,plano:assessorado}')
         || '{"livro":336.7,"revista":658.8,"servico":5004.5,"por_valor":{"5000":{"livro":336.7,"revista":658.8,"servico":4004.5}}}'::jsonb)::text
 where key = 'nf_emissao';
update public.regra_negocio
   set descricao = descricao || ' Assessoria (dono, 30/12): inclui também o Guia das primeiras 48 horas (197,00); na nota de R$ 5.000, livros e guia 336,70 + revista 658,80 + serviço 4.004,50.'
 where chave = 'revista.mensal' and descricao not like '%Guia das primeiras 48 horas%';
