-- 28/12 (dono): (1) todo link agendado tem transcrição; o que já estava marcado fica como está. (2) Assessoria vai ao especialista; curso e
-- Investidor Pro se vendem na conversa, e a reunião só em último caso, para quem tem o perfil e pediu. Código: api/_wa-agenda.js e api/_wa-qualificacao.js.
update public.regra_negocio
   set valor = valor || '{"ultimo_caso":{"quer_aprender":true,"ouviu_curso_e_pro":true,"pediu_especialista":true},"sala_com_transcricao_desde":"2026-12-28T12:30:00Z"}'::jsonb,
       descricao = replace(descricao, 'sem exceções. Vale', 'com uma exceção (dono, 28/12), o último caso: quer aprender primeiro, tem cidade, objetivo e R$ 100 mil ou mais, já ouviu o curso e o Investidor Pro, não fechou e pediu o especialista. Curso e mensalidade se vendem na conversa. Todo link marcado a partir de 28/12 9h30 é de sala com transcrição: se o Google falhar, o sistema tenta de novo e só então manda o link (a menos de 2 h, vale o link fixo). Vale')
 where chave = 'agenda.reuniao_assessoria' and descricao like '%sem exceções. Vale%';

update public.ia_diretrizes
   set regra = 'Reunião com o especialista é da Assessoria: só com cidade, objetivo, querer comprar logo e R$ 100 mil ou mais disponíveis hoje (bem a vender não conta). Faltou um dado: pergunte só ele. Sem o perfil: venda aqui o curso e, se achar caro, o Investidor Pro. Último caso: quer aprender primeiro, tem o resto do perfil, ouviu os dois, não fechou e ELA MESMA pediu o especialista: pode agendar. Nunca ofereça isso.',
       porque = 'Dono, 28/12: assessoria vai ao especialista; curso e mensalidade se vendem direto no WhatsApp, reunião só em último caso para quem tem perfil. (Antes, 27/12: sem exceção.)'
 where id = 59 and status = 'ativa';
