-- SPLIT DO ROMUALDO RELIGADO (13/12, dono): "o split de pagamento vai para quem é parceiro e tem conta no Asaas ... No
-- caso aqui do Romualdo é a mesma coisa. As vendas feitas a partir de quando ele cadastrou o Wallet ID ... ele vai
-- receber o split. Se por algum motivo o split não foi feito, vai para a conta da BidPro e é repassada via solicitação
-- de saque". Reverte 20261213n: a carteira dele (cadastrada pela equipe em 11/12, ativa) volta a receber split sem os
-- requisitos do cadastro do app. O que não sair por split cai no saldo e segue o saque (nota fiscal + CNPJ do sócio).

update public.regra_negocio
   set ativo = true,
       descricao = descricao || ' RELIGADA em 13/12 pelo dono: a carteira Asaas cadastrada recebe o split; o que não sair por split segue o saque com nota.',
       atualizado_em = now()
 where chave = 'comissao.split_sem_requisitos';
