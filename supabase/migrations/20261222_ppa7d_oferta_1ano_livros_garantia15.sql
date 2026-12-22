-- PPA7D, oferta do webinar de 22/12 (dono): R$ 997, 1 ano de Investidor Pro + 3 e-books, garantia de 15 dias, sem prazo.
-- As funções são alteradas por troca de trecho sobre a definição vigente; trecho não encontrado = erro (nada muda calado).

alter table public.cursos_admin add column if not exists garantia_dias int;
alter table public.cursos_admin add column if not exists assinante_soma_meses boolean not null default false;
comment on column public.cursos_admin.garantia_dias is 'Garantia incondicional do curso em dias, para compra sem código de campanha. Nulo = só os 7 dias do CDC.';
comment on column public.cursos_admin.assinante_soma_meses is 'true: assinante do mesmo plano paga o preço cheio e SOMA os meses. false: paga a diferença e não ganha os meses (regra de 05/12).';

create or replace function pg_temp.trocar(p_fn regprocedure, p_de text, p_para text) returns void language plpgsql as $t$
declare d text := pg_get_functiondef(p_fn);
begin
  if position(p_para in d) > 0 then return; end if;            -- já aplicada
  if (length(d) - length(replace(d, p_de, ''))) <> length(p_de) then
    raise exception 'trecho não encontrado (ou repetido) em %: %', p_fn, left(p_de, 80);
  end if;
  execute replace(d, p_de, p_para);
end $t$;

-- 1) Assinante do mesmo plano: com assinante_soma_meses, preço cheio e meses concedidos.
select pg_temp.trocar('public.comprar_produto_iniciar(uuid,text,uuid,text,jsonb)',
$a$       and coalesce(v_concede_meses,0) > 0 then
      select preco into v_mensal$a$,
$b$       and coalesce(v_concede_meses,0) > 0
       and not coalesce((select ca.assinante_soma_meses from cursos_admin ca where ca.id = p_produto_id), false) then  -- produto.assinante_soma_meses
      select preco into v_mensal$b$);

-- 2) Garantia: vale a da oferta de campanha; sem código, a do cadastro do curso.
select pg_temp.trocar('public.garantia_campanha_avaliar(uuid,uuid)',
$a$  if c.oferta_campanha is null then return jsonb_build_object('pode', false, 'motivo', 'sem_oferta_campanha'); end if;
  select * into o from produto_oferta_campanha where codigo = c.oferta_campanha and produto_tipo = c.produto_tipo and produto_id = c.produto_id;$a$,
$b$  if c.oferta_campanha is null then  -- produto.garantia_curso
    select ca.garantia_dias into o from cursos_admin ca where c.produto_tipo = 'curso' and ca.id = c.produto_id;
    if coalesce(o.garantia_dias, 0) <= 0 then return jsonb_build_object('pode', false, 'motivo', 'sem_oferta_campanha'); end if;
  else
    select garantia_dias into o from produto_oferta_campanha where codigo = c.oferta_campanha and produto_tipo = c.produto_tipo and produto_id = c.produto_id;
  end if;$b$);

-- 3) Estorno: no assinante pago os meses do curso moram em plano_vencimento; devolveu o dinheiro, eles saem.
select pg_temp.trocar('public.estornar_compra_produto(text)',
$a$      else
        v_cortesia := 'mantida_plano_pago';$a$,
$b$      else
        update public.perfis p set plano_vencimento = (
            select max(cp.plano_concedido_ate) from public.compras_produtos cp
             where cp.user_id = v_c.user_id and cp.status = 'ativo' and coalesce(cp.plano_concedido,'') <> ''
               and cp.plano_concedido_ate > now())
         where p.id = v_c.user_id and p.plano_ciclo = 'mensal' and p.plano_vencimento > now();
        -- ANUAL: a data soma o ano da assinatura com os meses do curso; saem só os do curso.
        update public.perfis p set plano_vencimento = greatest(now(), p.plano_vencimento - make_interval(months => ca.concede_meses))
          from public.compras_produtos cp join public.cursos_admin ca on ca.id = cp.produto_id and cp.produto_tipo = 'curso'
         where cp.id = v_c.id and ca.assinante_soma_meses and ca.concede_meses > 0
           and p.id = v_c.user_id and p.plano_ciclo = 'anual' and p.plano_vencimento > now();
        v_cortesia := 'mantida_plano_pago';$b$);

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo) values
 ('produto.assinante_soma_meses', '{"coluna":"cursos_admin.assinante_soma_meses"}'::jsonb,
  'Curso com assinante_soma_meses: quem já é Investidor Pro paga o preço cheio e SOMA os meses do curso ao período que tem (PPA7D, dono, 22/12). Sem a marca vale a regra de 05/12: paga a diferença e não ganha os meses.',
  array['comprar_produto_iniciar'], true),
 ('produto.garantia_curso', '{"coluna":"cursos_admin.garantia_dias"}'::jsonb,
  'Garantia incondicional do curso (cursos_admin.garantia_dias; PPA7D = 15 dias do pagamento) para compra sem código de campanha. Reembolso integral pelo mesmo botão e pelas mesmas pessoas de produto.garantia_campanha.',
  array['garantia_campanha_avaliar'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

update public.cursos_admin set
  subtitulo = 'Treinamento + 1 ano do BidPro Investidor Pro + 3 livros',
  descricao = 'Um treinamento direto ao ponto para você sair da teoria e chegar ao primeiro lance com método: entender onde está o lucro (e onde ele some), montar o seu funil de oportunidades e avaliar cada imóvel com a ajuda da inteligência artificial do BidPro. Junto com as aulas, você recebe 1 ano do BidPro Investidor Pro para aplicar o que aprendeu em leilões reais e 3 livros digitais: "Lucre Antes de Arrematar", "O Lance Que Muda Tudo" e "Leilões Caixa: Mais Fácil do que Você Imagina".',
  concede_plano = 'top2', concede_meses = 12, garantia_dias = 15, assinante_soma_meses = true,
  bonus_produtos = '[{"tipo":"ebook","id":"8d5b67de-b451-43aa-9c8d-7480dc02599d"},{"tipo":"ebook","id":"5c78ab35-9810-48b2-8801-16d50bc94f50"},{"tipo":"ebook","id":"619871ee-d8a6-483c-a08e-193aa53ab295"}]'::jsonb,
  ficha_ia = $f$Formato: treinamento online e gravado, para assistir quando quiser, pensado para 7 dias, um tema por dia, com uma tarefa prática por dia. São 7 aulas curtas e diretas: as Aulas 1 a 5 já estão publicadas, e a 6 e a 7 entram na área do aluno em sequência. As quatro primeiras têm de 12 a 15 minutos e a quinta tem 24 minutos; não há total de horas para informar enquanto a 6 e a 7 não entram.
Para quem é: quem está começando e quer encontrar, analisar e planejar uma arrematação com método, sem virar especialista nem advogado. Serve para comprar para revender, alugar ou morar.
Grade: Dia 1, como o lucro é construído antes do lance e o seu perfil de operação. Dia 2, como achar boas oportunidades e montar um funil de imóveis. Dia 3, análise de mercado: quanto o imóvel vale de verdade. Dia 4, análise técnica: quanto investir em reforma e melhorias. Dia 5, análise jurídica: edital, matrícula, dívidas, ocupação e o que levar ao advogado. Dia 6, planejamento financeiro e cálculo do lance máximo. Dia 7, preparação, habilitação e participação no leilão.
Prática: o aluno preenche o Dossiê de Arrematação com imóveis reais, usando a plataforma BidPro.
Preço: R$ 997 à vista (Pix ou boleto) ou em até 12 vezes no cartão, com juros por conta do cliente. Não há desconto nem prazo de encerramento para informar.
Incluso na compra e liberado sozinho com o pagamento aprovado: 1 ano (12 meses) do BidPro Investidor Pro, valor R$ 899, com até 10 relatórios de mercado e até 10 relatórios documentais e jurídicos por mês, filtros, busca salva e calculadora de lance; e 3 livros digitais, valor R$ 74,70: "Lucre Antes de Arrematar", "O Lance Que Muda Tudo" e "Leilões Caixa: Mais Fácil do que Você Imagina". Quem já é Investidor Pro soma os 12 meses ao período que já tem.
Bônus de conteúdo, sem custo adicional: workshop "Como comprar imóveis de leilão financiados e parcelados" (R$ 497); workshop "Estratégias para tomar posse de imóveis arrematados, mesmo que estejam ocupados" (R$ 297); guia "O que fazer nas primeiras 48 horas após a arrematação" (R$ 197); dois encontros ao vivo com o Tarcísio para analisar oportunidades reais (R$ 497); e aula "Arrematar em parceria e prestar assessoria a investidores" (R$ 497). A data de entrega destes bônus de conteúdo ainda não foi anunciada: se perguntarem, diga isso com franqueza.
Valor total da oferta: R$ 3.955,70. O cliente paga só R$ 997.
Garantia: incondicional de 15 dias a partir do pagamento, com reembolso integral.
Acesso: vitalício às 7 aulas do treinamento. O prazo de 1 ano é só da plataforma Investidor Pro; depois a conta volta ao plano gratuito, sem cobrança automática.
O curso não promete lucro e não substitui o advogado: a validação jurídica final antes do lance é de um profissional.
Suporte ao aluno: pelo WhatsApp, com o Romualdo, da equipe. Tira dúvidas do treinamento; não é análise individual de edital nem de imóvel, que é o serviço da Assessoria.$f$
where id = '76a935f1-6a1c-4d87-bc20-33b1699db330' and slug = 'ppa7d';
