-- 28/12 (dono, caso Carmen): alerta de imóvel novo só é citado recomendando o Investidor Pro. Código: api/_wa-sem-imovel.js.
insert into public.ia_diretrizes (tema, regra, porque, origem, status, prioridade, decidido_em)
select 'imoveis',
  'Alerta de imóvel novo: a quem não tem plano pago, só cite recomendando assinar o Investidor Pro, onde ela salva a busca e recebe o aviso por e-mail. Quem ativa é ela, na plataforma: nunca diga que você vai criar, montar ou deixar o alerta ativado. Quem tem o perfil da Assessoria segue para a reunião.',
  'Dono, 28/12: na conversa com a Carmen o Fred ofereceu alerta sem ela ter plano; "ele pode oferecer essa funcionalidade recomendando assinar o Investidor Pro".',
  'dono', 'ativa', 1, now()
where not exists (select 1 from public.ia_diretrizes where origem = 'dono' and regra like 'Alerta de imóvel novo:%');
