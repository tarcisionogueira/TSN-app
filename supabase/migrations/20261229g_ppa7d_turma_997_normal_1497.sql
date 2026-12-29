-- PPA7D com DUAS ofertas (dono, 29/12): "colocar de 1497 por 997. E a oferta normal disponível no sistema por 1497 [...]
-- 1497 pelo treinamento e 1 ano de Investidor Pro" e "quando for encerrar a turma [...] a pessoa não vai ter os bônus".
--   Turma  (?oferta=TURMA-PPA7D): R$ 997 com 3 livros e bônus. Sem data de fim; encerrar = ativo=false ou fecha_em.
--   Normal (sem código): R$ 1.497, treinamento + 1 ano de Pro. Livros e bônus não entram.
-- Código que começa com TURMA- abre a PÁGINA de venda (ProdutoPublico.jsx); os demais abrem direto no pagamento.
-- Quem comprou antes desta migração continua com tudo.
alter table public.cursos_admin add column if not exists bonus_so_oferta_desde timestamptz;
comment on column public.cursos_admin.bonus_so_oferta_desde is
  'A partir desta data, bonus_produtos, o módulo "Bônus" e materiais com so_bonus só vão para compra com código de campanha. Nulo = vão para todos.';
alter table public.produto_oferta_campanha add column if not exists ficha_ia text;
comment on column public.produto_oferta_campanha.ficha_ia is
  'O que a IA do WhatsApp diz desta condição. Preenchida e com a oferta aberta, a IA oferece ESTA condição no lugar da normal. Nula = a IA ignora o código.';

insert into public.produto_oferta_campanha (codigo, produto_tipo, produto_id, preco, ativo, garantia_dias, descricao, inclui, ficha_ia)
values ('TURMA-PPA7D', 'curso', '76a935f1-6a1c-4d87-bc20-33b1699db330', 997, true, 15,
  'Turma atual: de R$ 1.497 por R$ 997, com os 3 livros e todos os bônus',
  '["Treinamento Pronto para Arrematar em 7 Dias, com acesso vitalício às aulas","1 ano do BidPro Investidor Pro (imóveis e veículos), com a Revista BidPro todo mês","Bônus: 3 livros digitais","Bônus: workshop Como comprar imóveis de leilão financiados e parcelados","Bônus: workshop Estratégias para tomar posse de imóveis arrematados, mesmo ocupados","Bônus: guia das primeiras 48 horas após a arrematação","Bônus: dois encontros ao vivo com o Tarcísio","Bônus: aula sobre arrematar em parceria e prestar assessoria a investidores"]'::jsonb,
  'Turma atual: de R$ 1.497 por R$ 997, com todos os bônus. O preço normal, R$ 1.497, é o do treinamento com 1 ano do Investidor Pro, sem bônus. Quando a turma encerrar, vale só o preço normal e os bônus saem. A data de encerramento ainda não foi definida: se perguntarem, diga isso com franqueza e não invente prazo, vaga nem outro desconto.
Bônus só desta turma, somando R$ 2.124,70: 3 livros digitais (R$ 139,70), "Lucre Antes de Arrematar", "O Lance Que Muda Tudo" e "Leilões Caixa: Mais Fácil do que Você Imagina"; workshop "Como comprar imóveis de leilão financiados e parcelados" (R$ 497); workshop "Estratégias para tomar posse de imóveis arrematados, mesmo que estejam ocupados" (R$ 297); guia "O que fazer nas primeiras 48 horas após a arrematação" (R$ 197); dois encontros ao vivo com o Tarcísio para analisar oportunidades reais (R$ 497); e aula "Arrematar em parceria e prestar assessoria a investidores" (R$ 497). Os livros, os workshops, a aula e o guia (PDF na Aula 7) são liberados com o pagamento. A data dos encontros ao vivo ainda não foi anunciada: se perguntarem, diga isso.')
on conflict (codigo) do nothing;

update public.cursos_admin set
  preco = 1497,
  bonus_so_oferta_desde = now(),
  subtitulo = 'Treinamento + 1 ano do BidPro Investidor Pro',
  descricao = 'Um treinamento direto ao ponto para você sair da teoria e chegar ao primeiro lance com método: entender onde está o lucro (e onde ele some), montar o seu funil de oportunidades e avaliar cada imóvel com a ajuda da inteligência artificial do BidPro. Junto com as aulas, você recebe 1 ano do BidPro Investidor Pro, com imóveis, veículos e a Revista BidPro todo mês, para aplicar o que aprendeu em leilões reais.',
  ficha_ia = 'Formato: treinamento online e gravado, para assistir quando quiser, pensado para 7 dias, um tema por dia, com uma tarefa prática por dia. São 7 aulas curtas e diretas, todas já publicadas na área do aluno, de 12 a 24 minutos cada, somando cerca de 1 hora e 50 minutos.
Para quem é: quem está começando e quer encontrar, analisar e planejar uma arrematação com método, sem virar especialista nem advogado. Serve para comprar para revender, alugar ou morar.
Grade: Dia 1, como o lucro é construído antes do lance e o seu perfil de operação. Dia 2, como achar boas oportunidades e montar um funil de imóveis. Dia 3, análise de mercado: quanto o imóvel vale de verdade. Dia 4, análise técnica: quanto investir em reforma e melhorias. Dia 5, análise jurídica: edital, matrícula, dívidas, ocupação e o que levar ao advogado. Dia 6, planejamento financeiro e cálculo do lance máximo. Dia 7, preparação, habilitação e participação no leilão.
Prática: o aluno preenche o Dossiê de Arrematação com imóveis reais, usando a plataforma BidPro.
Pagamento: à vista (Pix ou boleto) ou em até 12 vezes no cartão, com juros por conta do cliente. O valor é o desta linha do catálogo.
Incluso e liberado sozinho com o pagamento aprovado: 1 ano (12 meses) do BidPro Investidor Pro, que vale para imóveis e veículos: até 10 relatórios de mercado, até 10 documentais e jurídicos e até 10 de veículos por mês, filtros, busca salva e calculadora de lance, mais a Revista BidPro, uma edição digital por mês. Quem já é Investidor Pro soma os 12 meses ao período que já tem.
Garantia: incondicional de 15 dias a partir do pagamento, com reembolso integral.
Acesso: vitalício às 7 aulas do treinamento. O prazo de 1 ano é só da plataforma Investidor Pro; depois a conta volta ao plano gratuito, sem cobrança automática.
O curso não promete lucro e não substitui o advogado: a validação jurídica final antes do lance é de um profissional.
Suporte ao aluno: pelo WhatsApp, com o Romualdo, da equipe. Tira dúvidas do treinamento; não é análise individual de edital nem de imóvel, que é o serviço da Assessoria.'
where id = '76a935f1-6a1c-4d87-bc20-33b1699db330';

-- O guia das 48 horas é material da Aula 7: marcado para a tela esconder de quem comprou sem bônus.
update public.aulas_admin a set materiais =
  (select jsonb_agg(case when m->>'nome' ilike 'Guia das primeiras 48 horas%' then m || '{"so_bonus":true}'::jsonb else m end)
     from jsonb_array_elements(a.materiais::jsonb) m)
 where a.curso_id = '76a935f1-6a1c-4d87-bc20-33b1699db330' and a.materiais::text ilike '%primeiras 48 horas%';

-- Bônus em vídeo: compra sem código, feita depois da virada, não abre o módulo "Bônus".
create or replace function public.aula_pode_assistir(p_aula uuid, p_user uuid)
 returns boolean language sql stable security definer set search_path to 'public'
as $function$
  -- Regra de negócio aplicada aqui: produto.oferta_campanha
  with a as (
    select al.id, al.curso_id, coalesce(al.gratis, false) as gratis, coalesce(al.modulo, '') as modulo
      from public.aulas_admin al where al.id = p_aula
  ),
  c as (
    select cu.id, coalesce(cu.gratuito, false) as gratuito, cu.bonus_so_oferta_desde as desde,
           coalesce(cu.planos_gratis, '{}'::text[]) as planos_gratis
      from public.cursos_admin cu join a on a.curso_id = cu.id
  ),
  u as (select p.role from public.perfis p where p.id = p_user)
  select case
    when not exists (select 1 from a) then false
    when (select gratuito from c) then true
    when (select gratis from a)   then true
    when exists (select 1 from public.compras_produtos cp
                  where cp.user_id = p_user and cp.produto_tipo = 'curso'
                    and cp.produto_id = (select curso_id from a)
                    and cp.status = 'ativo'
                    and ((select modulo from a) <> 'Bônus' or (select desde from c) is null
                         or cp.oferta_campanha is not null or cp.criado_em < (select desde from c))) then true
    when (select role from u) in ('assessorado','assessorado_anual',
                                  'clube','clube_anual','analista','consultor','advogado','admin')
      then true
    when exists (select 1 from c where (select role from u) = any (c.planos_gratis)) then true
    when (select role from u) = 'top2'
         and exists (select 1 from c where 'top2_anual' = any (c.planos_gratis)) then true
    else false
  end;
$function$;

-- Três ajustes cirúrgicos em funções grandes. Se o trecho não for encontrado, a migração para.
do $do$
declare d text; n text;
begin
  -- (a) o módulo de bônus some da área do aluno que comprou sem ele
  d := pg_get_functiondef('public.curso_modulos_liberacao(uuid)'::regprocedure);
  n := replace(d, 'from public.aulas_admin a where a.curso_id = p_curso',
    E'from public.aulas_admin a where a.curso_id = p_curso\n       and not (a.modulo = ''Bônus'' and not public.aula_pode_assistir(a.id, v_user)\n                and exists (select 1 from public.compras_produtos cp where cp.user_id = v_user and cp.produto_tipo = ''curso''\n                             and cp.produto_id = p_curso and cp.status = ''ativo''))');
  if n = d then raise exception 'curso_modulos_liberacao mudou'; end if;
  execute n;
  -- (b) concluir o curso conta só as aulas que a pessoa pode ver
  d := pg_get_functiondef('public.aula_registrar_trechos(uuid,jsonb,numeric,boolean)'::regprocedure);
  n := replace(d, 'select count(*) into v_total from public.aulas_admin where curso_id = v_curso;',
    'select count(*) into v_total from public.aulas_admin al where al.curso_id = v_curso and public.aula_pode_assistir(al.id, v_user);');
  if n = d then raise exception 'aula_registrar_trechos mudou'; end if;
  execute n;
  -- (c) os livros de bônus só vão com a compra da campanha
  d := pg_get_functiondef('public.confirmar_compra_produto(uuid,text,text)'::regprocedure);
  n := replace(d, E'  v_bonus := coalesce(v_bonus, ''[]''::jsonb);\n',
    E'  v_bonus := coalesce(v_bonus, ''[]''::jsonb);\n  -- 29/12 (dono): bônus só para quem compra pela oferta da turma (cursos_admin.bonus_so_oferta_desde)\n  if v_tipo = ''curso''\n     and exists (select 1 from cursos_admin ca where ca.id = v_prod and ca.bonus_so_oferta_desde is not null)\n     and (select cp.oferta_campanha from compras_produtos cp where cp.id = p_compra_id) is null then\n    v_bonus := ''[]''::jsonb;\n  end if;\n');
  if n = d then raise exception 'confirmar_compra_produto mudou'; end if;
  execute n;
end $do$;

-- Nota: a venda de R$ 1.497 não leva livros, então a divisão dela é revista + serviço (emissão segue desligada).
update public.app_config set value = jsonb_set(value::jsonb,
  '{composicoes,curso:76a935f1-6a1c-4d87-bc20-33b1699db330,por_valor}',
  '{"1497":{"revista":658.8,"servico":838.2}}'::jsonb, true)::text
where key = 'nf_emissao';

update public.regra_negocio set descricao = 'Condição especial de CAMPANHA (dono, 11/12): o preço especial vale só para quem chega pelo link da campanha (?oferta=<código>), conferido no servidor (produto, ativo, prazo). Compra avulsa, sem código, paga o preço cheio do cadastro. PPA7D (dono, 29/12): normal R$ 1.497 com treinamento + 1 ano de Investidor Pro, sem livros nem bônus; turma atual (TURMA-PPA7D) R$ 997 com 3 livros e todos os bônus, até o dono encerrar.'
where chave = 'produto.oferta_campanha';

update public.ia_diretrizes set regra = replace(regra, 'Se R$ 997 pesar', 'Se o preço do curso pesar') where id = 12;

-- O roteiro da aula de 05/01 proibia citar bônus; os da turma são reais e estão no catálogo.
update public.app_config set value = replace(value, 'Não prometa bônus, prazo nem vaga limitada', 'Bônus, só os que estão no CATÁLOGO; não prometa prazo nem vaga limitada')
where key = 'wa_lancamentos';
