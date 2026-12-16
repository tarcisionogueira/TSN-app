-- Ficha do curso para a IA do WhatsApp responder quem quer comprar (só fatos confirmados; aplicada em 15/12).
alter table public.cursos_admin add column if not exists ficha_ia text;
comment on column public.cursos_admin.ficha_ia is 'Fatos confirmados do curso para a IA responder quem quer comprar (WhatsApp). Só fato: o que não estiver aqui a IA diz que não tem confirmado.';

update public.cursos_admin set ficha_ia = $f$Formato: treinamento online e gravado, para assistir quando quiser, pensado para 7 dias, um tema por dia, com uma tarefa prática por dia. São aulas curtas e diretas: as três primeiras já estão no ar e têm de 12 a 14 minutos cada; as demais estão sendo gravadas e entram na área do aluno em sequência, por isso a duração total ainda não está fechada.
Para quem é: quem está começando e quer encontrar, analisar e planejar uma arrematação com método, sem virar especialista nem advogado. Serve para comprar para revender, alugar ou morar.
Grade: Dia 1, como o lucro é construído antes do lance e o seu perfil de operação. Dia 2, como achar boas oportunidades e montar um funil de imóveis. Dia 3, análise de mercado: quanto o imóvel vale de verdade. Dia 4, análise técnica: quanto investir em reforma e melhorias. Dia 5, análise jurídica: edital, matrícula, dívidas, ocupação e o que levar ao advogado. Dia 6, planejamento financeiro e cálculo do lance máximo. Dia 7, preparação, habilitação e participação no leilão.
Prática: o aluno preenche o Dossiê de Arrematação com imóveis reais, usando a plataforma BidPro.
Plataforma incluída: 90 dias do Investidor Pro, com até 10 relatórios de mercado e até 10 relatórios documentais e jurídicos por mês, filtros, busca salva e calculadora de lance. Os 90 dias são da plataforma, não das aulas.
O curso não promete lucro e não substitui o advogado: a validação jurídica final antes do lance é de um profissional.
Só para quem compra na condição especial da palestra, até 19/12 às 23h59: R$ 397 à vista ou 12 vezes de R$ 41,06 no cartão; garantia de 15 dias com devolução integral; e os bônus: workshop de financiamento e parcelamento, workshop de posse de imóveis ocupados, Guia das Primeiras 48 Horas após a arrematação e dois encontros ao vivo com o Tarcísio para analisar oportunidades reais. A data dos bônus ainda não foi anunciada.$f$
 where id = '76a935f1-6a1c-4d87-bc20-33b1699db330';
