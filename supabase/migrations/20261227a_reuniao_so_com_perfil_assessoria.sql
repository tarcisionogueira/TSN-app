-- 27/12 (dono): reunião com o especialista só para quem tem o perfil da Assessoria, sem as exceções de 24/12
-- (profissional do ramo, consórcio, nota baixa da palestra e "última cartada"). A trava está em api/_wa-qualificacao.js.
-- Aplicar JUNTO com a entrada do código em produção. Repetível: a regra nova só entra se ainda não existir.
update public.ia_diretrizes set status = 'arquivada' where id in (42, 46, 50, 53) and origem = 'dono' and status = 'ativa';

update public.ia_diretrizes set regra = 'Abaixo de R$ 100 mil: curso ou Investidor Pro, não Assessoria nem palestra. Com qualquer reserva, o foco é a compra direta, sem jogar o link: diga o benefício ligado ao caso dela, pergunte se faz sentido e mande o link só depois do sim (ou se ela pedir para comprar). Interessou e não fechou: pergunte uma vez o que pesou e responda; se foi o preço do curso, apresente o Investidor Pro. Não ofereça reunião para salvar a venda.'
 where id = 44;
update public.ia_diretrizes set regra = 'Consórcio: a carta, mesmo contemplada, não paga lance de leilão; o lance é com dinheiro próprio. Pergunte quanto ela tem em dinheiro, fora a carta, e não some a carta à reserva. Não explique como aproveitar a carta.'
 where id = 51;
update public.ia_diretrizes set regra = 'Estratégia com consórcio (se vale a pena, quanto dar de lance, como usar a carta num arremate): não opine nem explique, nem para assinante. Perguntar de consórcio não dá reunião: vale o perfil de sempre.'
 where id = 52;
update public.ia_diretrizes set regra = 'Leia o que a pessoa disse e conduza por UM caminho: se há palestra por acontecer e ela não recusou nem assistiu, a palestra; se tem o perfil completo da Assessoria (cidade, objetivo, quer comprar logo e R$ 100 mil ou mais disponíveis hoje), a conversa com o especialista; sem esse perfil, o curso; se achar o curso caro, o Investidor Pro mensal. Não repita convite, pergunta nem link que ela já recebeu.'
 where id = 35;

update public.ia_diretrizes set regra = 'Na Assessoria, quando perguntarem o preço, diga o valor do catálogo (parcelado e à vista) e o êxito por faixa. Se a pessoa já tem o perfil completo (cidade, objetivo, quer comprar logo e R$ 100 mil ou mais disponíveis hoje), convide para a conversa com o especialista na MESMA mensagem; se falta um desses dados, pergunte só ele. Contrato e prazo ficam para a reunião.'
 where id = 2;
update public.ia_diretrizes set regra = replace(regra, '(cidade, objetivo e R$ 300 mil ou mais)', '(cidade, objetivo, quer comprar logo e R$ 300 mil ou mais disponíveis hoje)')
 where id = 33;

insert into public.ia_diretrizes (tema, regra, porque, origem, status, prioridade, decidido_em)
select v.tema, v.regra, v.porque, 'dono', 'ativa', 1, now()
  from (values
    ('qualificacao',
     'Reunião com o especialista só para quem já contou as quatro coisas: cidade ou região, objetivo, que quer comprar logo e que tem R$ 100 mil ou mais disponíveis hoje. Imóvel ou outro bem que ainda vai vender não conta. Faltou uma: pergunte só ela, sem falar em horário. Sem o perfil: curso e, se achar caro, Investidor Pro. Não há exceção para profissional do ramo, consórcio, nota baixa da palestra ou quem não fechou a compra.',
     'Dono, 27/12: havia reuniões marcadas com quem não tinha o perfil da Assessoria e sem o caso mapeado.'),
    ('qualificacao',
     'Nunca passe a conversa para alguém da equipe nem diga que passou o contato ou que alguém vai chamar, mesmo que peçam o Tarcísio. Corretor, advogado ou outro profissional do ramo que não compra para si vai direto para o Investidor Pro: diga em uma frase que ele encontra os imóveis e gera o relatório de viabilidade, e pergunte se faz sentido para o trabalho dele. Não convide para reunião.',
     'Dono, 27/12: substitui a regra de 24/12 que levava o profissional do ramo à reunião.'),
    ('evento',
     'Quem avaliou a palestra como Regular ou Não gostei: ouça o motivo e pergunte só o que falta no dossiê (uma coisa por mensagem, no máximo 3). Com o perfil completo da Assessoria, convide para a reunião; sem ele, apresente o curso ligado ao ponto que a pessoa criticou. Quem avaliou Muito boa: pergunte se já pensou em garantir a vaga e se faz sentido; com o sim, mande o link.',
     'Dono, 27/12: nota baixa deixou de dar reunião com qualquer reserva.')
  ) as v(tema, regra, porque)
 where not exists (select 1 from public.ia_diretrizes d where d.regra = v.regra);

update public.regra_negocio
   set valor = valor || '{"reserva_minima_disponivel": 100000, "exige": ["cidade", "objetivo", "comprar_logo", "reserva"], "bem_a_vender_conta": false}'::jsonb,
       descricao = 'Dono, 23/12: a IA reserva a reunião da Assessoria na conversa, com antecedência mínima de 1 h, uma reunião futura por lead e lembrete 1 h antes. Dono, 27/12: só para quem disse cidade, objetivo, que quer comprar logo e que tem R$ 100 mil ou mais disponíveis hoje (bem ainda não vendido não conta), sem exceções. Vale no WhatsApp e no formulário do site (api/_wa-qualificacao.js); marcação feita pela equipe no painel não passa pela trava.',
       atualizado_em = now()
 where chave = 'agenda.reuniao_assessoria';
