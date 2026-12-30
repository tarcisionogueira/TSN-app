-- Bônus vendidos avulsos (dono, 30/12): 95% do valor no e-book e 5% no vídeo. Só a decisão; a nota muda quando os e-books forem aprovados e entregues.
update public.regra_negocio
   set descricao = descricao || ' Bônus com e-book (dono, 30/12): 95% do valor no e-book e 5% no vídeo (497 = 472,15 + 24,85; 297 = 282,15 + 14,85). Só entra na nota depois de os e-books serem aprovados pelo dono e entregues ao cliente. Na Assessoria de R$ 5.000 ficará: livros, guia e e-books 1.563,15 + revista 658,80 + serviço 2.778,05.'
 where chave = 'revista.mensal' and descricao not like '%95% do valor no e-book%';
