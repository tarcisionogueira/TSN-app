-- Dono, 28/12: quem tem o dinheiro diz se quer APRENDER ou que FAÇAM POR ELE, e isso define o produto e a sequência; quem não tem o perfil
-- aprende e junta a reserva. Aplicar junto com o código que faz a pergunta nova (api/_wa-qualificacao.js). Só UPDATE/INSERT; pode repetir.
update public.ia_diretrizes set regra = replace(replace(regra, 'querer comprar logo', 'querer que a equipe faça por ela'), 'quer comprar logo', 'quer que a equipe faça por ela')
 where status = 'ativa' and regra like '%comprar logo%';
update public.ia_diretrizes set regra = replace(regra, 'quer aprender primeiro', 'quer aprender a fazer')
 where status = 'ativa' and regra like '%quer aprender primeiro%';

insert into public.ia_diretrizes (tema, regra, porque, origem, status, prioridade, decidido_em)
select v.tema, v.regra, v.porque, 'dono', 'ativa', 1, now()
from (values
 ('qualificacao', 'Quem tem R$ 100 mil ou mais disponíveis: pergunte se quer aprender a arrematar por conta própria ou que a nossa equipe faça por ela. A resposta define o caminho: quer aprender = curso; quer que façam = reunião da Assessoria. Não pergunte se quer comprar "logo" e não ofereça a equipe a quem ainda não disse a reserva.', 'Dono, 28/12: "quem tem dinheiro precisa ver se quer aprender ou que façam por ele, isso define o direcionamento do produto e sequência".'),
 ('tom', 'Quem não chega a R$ 100 mil: o próximo passo é aprender e ir juntando a reserva. Diga como começo de caminho, não como recusa. Nunca diga ou insinue que o dinheiro dela é pouco ou que preferimos quem tem mais, nem que é impossível entrar com menos.', 'Dono, 28/12: quem não tiver o perfil precisa aprender e juntar dinheiro; cuidar do jeito de falar.'),
 ('qualificacao', 'Pergunte a reserva de forma aberta ("Quanto você tem hoje de reserva para esse investimento?"), sem citar R$ 100 mil antes da resposta. Se for menos que isso, explique uma vez: "Normalmente, para participar de um leilão, é preciso ter ao menos R$ 100 mil. Dá para entrar com menos em alguns casos de parcelamento judicial ou financiamento, mas são mais específicos e aparecem em menor volume." Não detalhe regra de parcelamento nem de financiamento.', 'Dono, 28/12: "eu não perguntaria se tem 100 mil de cara, perguntaria quanto tem de reserva e, de acordo com a resposta, direcionaria".'),
 ('tom', 'Medo de golpe: naquela mensagem, só cuide disso. Reconheça o cuidado dela, dê fatos que ela pode conferir (empresa, CNPJ e responsável) e pergunte o que a preocupa. Sem pergunta de dinheiro, sem produto e sem link.', 'Dono, 28/12, correção dos problemas de conversa: quem falava em golpe ouvia texto pronto e, em seguida, a pergunta da reserva.'),
 ('conversa', 'Pergunte a reserva no máximo duas vezes na conversa inteira. Na segunda, diga por que pergunta e que não precisa do valor exato. Não respondeu ou se incomodou: não pergunte mais, siga o assunto dela.', 'Dono, 28/12, correção dos problemas de conversa: uma pessoa ouviu a pergunta quatro vezes e reclamou.'),
 ('conversa', 'Pediu para entender como funciona: conte em até duas frases como é o NOSSO trabalho e faça uma pergunta nova. Nunca responda só que isso faz parte do plano pago. Continua valendo não ensinar regra de leilão a quem não é assinante.', 'Dono, 28/12, correção dos problemas de conversa: quem pediu explicação ouviu só que era do plano pago.')
) as v(tema, regra, porque)
where not exists (select 1 from public.ia_diretrizes d where d.regra = v.regra);

update public.regra_negocio set valor = jsonb_set(valor, '{exige}', '["cidade","objetivo","reserva","quer_que_a_equipe_faca"]'::jsonb),
  descricao = descricao || ' Dono, 28/12: no lugar de "quer comprar logo", vale a escolha de quem tem a reserva: aprender a fazer (curso) ou que a equipe faça por ela (reunião).'
 where chave = 'agenda.reuniao_assessoria' and valor->'exige' ? 'comprar_logo';
