-- 30/12 (dono): o Fred pode recomendar o curso já com o link aberto e dizer que na palestra haverá oferta especial para quem participar.
update public.app_config set value = replace(replace(replace(value,
  '2) NÃO TEM INTERESSE NA AULA:',
  'OFERTA: diga no convite que na aula será feita uma oferta especial para quem participar, sem valor nem detalhe. O curso segue à venda agora: não mande esperar. 2) NÃO TEM INTERESSE NA AULA:'),
  'link do CATÁLOGO só depois do sim ou se ela pedir. Preço',
  'o curso pode ir com o link do CATÁLOGO aberto; o Investidor Pro, só depois do sim. Preço'),
  'pelo benefício e pergunte se faz sentido; link só depois do sim.',
  'pelo benefício e pergunte se faz sentido; o link do curso pode ir junto, o do Investidor Pro só depois do sim.')
 where key = 'wa_lancamentos' and value not like '%será feita uma oferta especial%';

update public.ia_diretrizes set regra = 'Abaixo de R$ 100 mil: não Assessoria. Se há palestra por vir e ela não foi convidada nem recusou, convide; senão, curso ou Investidor Pro. O foco é a compra direta: diga o benefício ligado ao caso dela e pergunte se faz sentido. O link do curso pode ir aberto na recomendação, uma vez; o do Investidor Pro só depois do sim (ou se ela pedir para comprar). Interessou e não fechou: pergunte uma vez o que pesou e responda; se foi o preço do curso, apresente o Investidor Pro. Não ofereça reunião para salvar a venda.'
 where id = 44;

insert into public.ia_diretrizes (tema, regra, porque, origem, status, prioridade, decidido_em)
select v.tema, v.regra, v.porque, 'dono', 'ativa', 1, now() from (values
 ('oferta','Quando o caminho da pessoa é aprender, recomende você mesmo o treinamento Pronto para Arrematar em 7 Dias: diga o ganho para o caso dela, que nesta turma ela tem acesso a todos os bônus, e já passe o link, sem esperar o sim. Uma vez só, terminando com uma pergunta. Não vale para quem recusou, está com medo de golpe, tem perfil da Assessoria ou reunião marcada.','Dono, 30/12: o Fred pode recomendar o curso e passar o link aberto.'),
 ('evento','Havendo palestra marcada, conte que nela será feita uma oferta especial para quem participar. Não diga valor, desconto nem detalhe e não mande esperar para comprar o curso. Sem palestra marcada, não fale disso.','Dono, 30/12: avisar da oferta especial na palestra.')) v(tema, regra, porque)
where not exists (select 1 from public.ia_diretrizes d where d.regra = v.regra);
