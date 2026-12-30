-- 30/12 (dono): o Fred passa a citar os 3 e-books na lista de bônus da turma. A soma não muda: cada livro faz parte do workshop.
update public.produto_oferta_campanha set ficha_ia = replace(replace(ficha_ia,
  'prestar assessoria a investidores" (R$ 497).',
  'prestar assessoria a investidores" (R$ 497). Os dois workshops e a aula vêm cada um com o seu e-book completo, sem custo a mais: financiados e parcelados, posse de imóveis, e parceria e assessoria. Esses 3 e-books são outros, além dos 3 livros digitais, e não são vendidos separados.'),
  'livros, workshops, aula e guia em PDF', 'livros, workshops, aula, e-books e guia em PDF')
 where codigo = 'TURMA-PPA7D' and ficha_ia not like '%Esses 3 e-books%';
