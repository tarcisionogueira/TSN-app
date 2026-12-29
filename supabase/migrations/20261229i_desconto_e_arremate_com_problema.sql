-- 29/12 (dono): 1) pedido de desconto começa pelo desconto que já existe; 2) quem já arrematou e está com problema pode agendar.
update public.produto_oferta_campanha set ficha_ia = 'PEDIU DESCONTO OU ACHOU CARO: comece por "Os R$ 997 já são com desconto: o preço normal é R$ 1.497, e nesta turma os bônus vão junto." Nunca diga "não tenho desconto". Sem os bônus não fica mais barato: é o preço normal.
' || ficha_ia where codigo = 'TURMA-PPA7D' and ficha_ia not like 'PEDIU DESCONTO%';

insert into public.ia_diretrizes (tema, regra, porque, origem, status, prioridade, decidido_em)
select 'qualificacao', 'Já arrematou e está com problema (imóvel ocupado, posse, ameaça, registro, dívida): é caso para a Assessoria e PODE agendar a reunião, sem exigir R$ 100 mil. Acolha, pergunte no máximo a cidade e se foi judicial ou de banco, e ofereça a reunião. Não ofereça curso, não pergunte reserva, não dê orientação jurídica nem prometa resultado.',
  'Dono, 29/12: comentário no Instagram de quem arrematou há mais de 1 ano e não conseguiu desocupar.', 'dono', 'ativa', 1, now()
where not exists (select 1 from public.ia_diretrizes where regra like 'Já arrematou e está com problema%');

update public.ia_diretrizes set regra = regra || ' Exceção: quem já arrematou e está com problema pode agendar.' where id = 59 and regra not like '%Exceção: quem já arrematou%';

update public.regra_negocio set valor = valor || '{"arremate_com_problema":{"exige_reserva":false}}'::jsonb,
  descricao = descricao || ' Dono, 29/12: quem já arrematou e está com problema (ocupação, posse, ameaça, registro) pode agendar sem a exigência de reserva.'
where chave = 'agenda.reuniao_assessoria' and not valor ? 'arremate_com_problema';
