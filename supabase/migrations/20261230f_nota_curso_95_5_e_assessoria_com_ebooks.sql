-- 30/12 (dono): "já usar 95/5" no curso de R$ 997, agora que os e-books dos bônus são entregues; a Assessoria passa a contar os
-- três. A emissão segue DESLIGADA (nf_emissao.ativo = false). Curso de R$ 1.497 não leva os e-books: por_valor intacto.
update public.app_config set value = jsonb_set(jsonb_set(value::jsonb,
  '{composicoes,curso:76a935f1-6a1c-4d87-bc20-33b1699db330}',
  (value::jsonb#>'{composicoes,curso:76a935f1-6a1c-4d87-bc20-33b1699db330}') || '{"livro":288.35,"revista":658.8,"servico":49.85}'::jsonb),
  '{composicoes,plano:assessorado}',
  (value::jsonb#>'{composicoes,plano:assessorado}') || '{"livro":1563.15,"revista":658.8,"servico":3778.05,"por_valor":{"5000":{"livro":1563.15,"revista":658.8,"servico":2778.05}}}'::jsonb)::text
 where key = 'nf_emissao';

update public.regra_negocio set descricao = descricao || ' Curso de R$ 997 com os e-books dos bônus (dono, 30/12, ciente do risco fiscal apontado): 95/5, livros e e-books 288,35 + revista 658,80 + serviço 49,85; substitui os 80/20 do curso. O curso de R$ 1.497 não leva os e-books e segue como estava. Assessoria já com os e-books: 1.563,15 + 658,80 + serviço 2.778,05 (R$ 5.000) ou 3.778,05 (R$ 6.000).'
 where chave = 'revista.mensal' and descricao not like '%substitui os 80/20 do curso%';
