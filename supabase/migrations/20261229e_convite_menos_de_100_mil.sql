-- 29/12 (dono): "pode convidar também quem tem menos de 100 mil". A aula gratuita vem antes; curso ou Investidor Pro, depois.
update public.ia_diretrizes
   set regra = replace(regra, 'Abaixo de R$ 100 mil: curso ou Investidor Pro, não Assessoria nem palestra.',
         'Abaixo de R$ 100 mil: não Assessoria. Se há palestra por vir e ela não foi convidada nem recusou, convide primeiro; senão, curso ou Investidor Pro.'),
       porque = left(coalesce(porque, '') || ' | Dono, 29/12: a palestra gratuita também é para quem tem menos de R$ 100 mil.', 600)
 where id = 44 and regra like 'Abaixo de R$ 100 mil: curso ou Investidor Pro, não Assessoria nem palestra.%';
