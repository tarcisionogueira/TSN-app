-- 29/12 (dono): capa do PPA7D com a foto nova. Aponta para o arquivo do site, o mesmo do banner,
-- para as duas nunca mais divergirem. A imagem antiga continua no bucket membros-capas.
update public.cursos_admin
   set capa_url = 'https://www.bidprobrasil.com.br/capa-curso-ppa7d.jpg'
 where id = '76a935f1-6a1c-4d87-bc20-33b1699db330';
