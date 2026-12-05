-- Comunicação do BidPro no masculino (dono, 05/12): descrição do curso de boas-vindas.
update public.cursos_admin
   set descricao = replace(descricao, 'o que a BidPro resolve e por que ela existe', 'o que o BidPro resolve e por que ele existe')
 where id = '610433b2-faf5-4c89-9daa-5bb86f7dd1b2';
