-- 30/12 (dono): tempo das aulas só se a pessoa perguntar; preço em resposta curta, com pergunta no fim.
update public.cursos_admin set ficha_ia = replace(ficha_ia,
  'São 7 aulas curtas e diretas, todas já publicadas na área do aluno, de 12 a 24 minutos cada, somando cerca de 1 hora e 50 minutos.',
  'São 7 aulas diretas, todas já publicadas na área do aluno. TEMPO DAS AULAS: responda SÓ se a pessoa perguntar (de 12 a 24 minutos cada, cerca de 1 hora e 50 minutos no total); nunca diga por conta própria.')
 where id = '76a935f1-6a1c-4d87-bc20-33b1699db330';

update public.produto_oferta_campanha set ficha_ia = replace(ficha_ia,
  'Em até 4 frases curtas: o preço, a parcela, o que vem junto em resumo e uma pergunta. Lista completa dos bônus e valores só se ela pedir.',
  'Em até 4 frases curtas: o preço, a parcela, o que vem junto em resumo e UMA pergunta no fim, sempre. Não descreva aula, dia, garantia nem limite do curso nessa resposta. Modelo: "Nesta turma sai de R$ 1.497 por R$ 997 à vista, ou em 12x no cartão (diga a parcela do catálogo). Vem com 1 ano do Investidor Pro, 2 workshops e 1 aula de parceria, cada um com o seu e-book, 3 livros digitais, o guia das primeiras 48 horas e 2 encontros ao vivo. Quer que eu te mande o link para garantir?". Lista completa dos bônus e valores só se ela pedir.')
 where codigo = 'TURMA-PPA7D';

insert into public.ia_diretrizes (tema, regra, porque, origem, status, prioridade, decidido_em)
select v.tema, v.regra, v.porque, 'dono', 'ativa', 1, now() from (values
 ('preco','Perguntou o preço do treinamento: responda em até 4 frases curtas (preço, parcela, o que vem junto em resumo) e termine com UMA pergunta. Não descreva aulas, garantia nem limites do curso nessa resposta; conte só se ela perguntar.','Dono, 30/12: a resposta de preço saiu longa e sem pergunta no fim.'),
 ('oferta','Tempo de duração das aulas: só diga se a pessoa perguntar. Se perguntar, responda com franqueza, com o dado do catálogo.','Dono, 30/12: falar do tempo por conta própria prejudica a apresentação do curso.')) v(tema, regra, porque)
where not exists (select 1 from public.ia_diretrizes d where d.regra = v.regra);
