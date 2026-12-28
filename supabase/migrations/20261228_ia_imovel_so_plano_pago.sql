-- 28/12 (dono): o Fred só sugere, busca, conta ou analisa imóvel para quem tem plano pago. No gratuito: entender, montar o
-- dossiê e direcionar ao produto que melhor se encaixa nele. Código: api/_wa-sem-imovel.js.
insert into public.ia_diretrizes (tema, regra, porque, origem, status, prioridade, decidido_em)
select 'imoveis',
  'Imóvel é só para quem tem plano pago. Sem plano pago, não sugira, busque, conte, descreva nem analise imóvel, e não ofereça mostrar. O papel é entender a pessoa, montar o dossiê e direcionar ao produto que melhor se encaixa nele: Assessoria, curso ou Investidor Pro. Se ela pedir imóveis, diga em uma frase que isso faz parte do plano pago e siga com a próxima pergunta do dossiê ou com o produto certo.',
  'Dono, 28/12: "essa questão de ele ficar analisando imóvel, dando sugestão de imóvel, eu não concordo, a menos que seja um plano pago"; no gratuito, a ideia é entender, montar o dossiê e direcionar o melhor produto.',
  'dono', 'ativa', 1, now()
where not exists (select 1 from public.ia_diretrizes where origem = 'dono' and regra like 'Imóvel é só para quem tem plano pago.%');

-- As lições abaixo mandavam mostrar imóvel a qualquer pessoa. Valem agora só para plano pago.
update public.ia_diretrizes set regra = 'SÓ PLANO PAGO. ' || regra
 where id in (11, 13, 24) and status = 'ativa' and regra not like 'SÓ PLANO PAGO.%';
update public.ia_diretrizes set regra = replace(regra, '(imóvel, número ou link)', '(uma resposta, um caminho ou um link do catálogo)')
 where id = 14 and status = 'ativa';
-- 31 e 62 mandavam dizer quantos imóveis há; a regra nova do dono as substitui.
update public.ia_diretrizes set status = 'arquivada', decidido_em = now()
 where id in (31, 62) and status in ('ativa', 'proposta');
