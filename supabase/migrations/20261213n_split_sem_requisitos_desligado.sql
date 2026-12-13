-- FIM DA DISPENSA DO SPLIT (13/12, dono): "devido à nova legislação tributária, todo mundo precisa de nota fiscal
-- independente do valor, e repasses são feitos somente para CNPJ vinculados ao sócio". A dispensa de 20261213i deixava
-- o Romualdo receber por split sem CNPJ validado — não pode mais. Desligada: parceiro_split_apto volta a exigir dele o
-- mesmo de todos (aceite dos Termos vigentes, identidade validada e CNPJ do qual é sócio, conferido no QSA). Até ele
-- completar, o split dele não sai e a comissão cai no saldo (saque com nota fiscal e destino PJ, como sempre).
-- A carteira em parceiro_split (cadastrada pela equipe em 11/12) também precisa ser conferida como sendo do CNPJ.

update public.regra_negocio
   set ativo = false,
       descricao = descricao || ' DESLIGADA em 13/12 pelo dono: nova legislação tributária exige nota fiscal em todo repasse e destino só em CNPJ do sócio.',
       atualizado_em = now()
 where chave = 'comissao.split_sem_requisitos';
