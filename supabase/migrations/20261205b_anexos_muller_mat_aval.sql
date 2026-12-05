-- Dado: dois anexos que a Müller mandou em 02/12 (resposta ao pedido de documento) entraram como 'outro'
-- porque o nome usa abreviação ('..._0001_Mat.pdf', '..._0001_Aval.pdf'). Com isso o documental da Onx
-- (lote 7a2671c6, Casa na Vila Ipiranga) saía "falta matrícula" com a matrícula no lote. A regra do inbound
-- foi corrigida no mesmo commit (api/inbound-juridico.js · tipoDoAnexoLeiloeiro). Escopo: só estes 2 ids.
update public.imovel_anexos set tipo = 'matricula'
 where id = 'df70c667-17b1-4f47-b031-55263c4be9aa' and tipo = 'outro';
update public.imovel_anexos set tipo = 'laudo'
 where id = 'f828e52b-8c0f-44c9-b7b2-a0ffff595c39' and tipo = 'outro';
