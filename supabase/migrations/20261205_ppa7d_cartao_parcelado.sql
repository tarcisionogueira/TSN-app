-- PPA7D (05/12): checkout pelo Asaas com duas formas de pagamento escolhidas na NOSSA tela.
--   · à vista no BOLETO, pelo preço do curso (linha digitável e PDF exibidos no app);
--   · parcelado no CARTÃO, em N vezes fixas, com o juro REPASSADO ao cliente (acréscimo % sobre o preço).
-- O preço do cartão mora no cadastro (servidor), nunca na tela: a tela só manda `meio`.
-- compras_produtos.valor continua sendo o preço do produto (base de comissão e de relatório);
-- o acréscimo do cartão é financiamento, cobrado no Asaas e não entra na comissão do parceiro.
alter table public.cursos_admin
  add column if not exists cartao_parcelas int,
  add column if not exists cartao_acrescimo_pct numeric;

comment on column public.cursos_admin.cartao_parcelas is
  'Se preenchido: o produto vende só pelo Asaas, com escolha boleto à vista × cartão em N parcelas fixas.';
comment on column public.cursos_admin.cartao_acrescimo_pct is
  'Juro repassado no cartão, % sobre o preço à vista. PPA7D: 397 → 492,72 (12x 41,06) = 24,1108%.';

-- Curso "Pronto para Arrematar em 7 Dias": R$ 397 + 90 dias de Investidor Pro (concede_plano/meses).
insert into public.cursos_admin
  (titulo, subtitulo, slug, preco, gratuito, ativo, concede_plano, concede_meses,
   cartao_parcelas, cartao_acrescimo_pct, nivel, categoria, emoji, cor)
select 'Pronto para Arrematar em 7 Dias',
       'Treinamento + 90 dias do BidPro Investidor Pro',
       'ppa7d', 397, false, true, 'top2', 3,
       12, 24.1108, 'Iniciante', 'Fundamentos', '🏠', '#082338'
 where not exists (select 1 from public.cursos_admin where slug = 'ppa7d');
