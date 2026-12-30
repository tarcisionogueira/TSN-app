-- 30/12 (dono): "pode colocar os ebooks no sistema e ligar aos bônus". Cada workshop leva o e-book do tema; a turma do
-- PPA7D leva os três. O TEXTO dos livros não vem para cá (repositório público): entrou pelo editor do painel.
-- colecao 'bonus' = só acompanha o workshop: fora das vitrines e do acesso automático do Investidor Pro.
do $m$
declare d text; n text;
begin
  d := pg_get_functiondef('public.ebook_tem_acesso(uuid)'::regprocedure);
  if d like '%''bonus''%' then return; end if;
  n := replace(d, 'id = p_id and colecao = ''avulso'')', 'id = p_id and colecao in (''avulso'', ''bonus''))');
  if n = d then raise exception 'ebook_tem_acesso mudou: ajuste na mão'; end if;
  execute n;
end $m$;

insert into public.ebooks_admin (id, titulo, descricao, capa_url, gratuito, ativo, preco, comissao_pct, tipo_conteudo, colecao) values
('b7a1f0c1-5d2e-4c3a-9f10-000000e00497','E-book: Imóveis de Leilão Financiados e Parcelados','O livro completo do workshop: os caminhos para comprar sem ter o valor inteiro na conta, as contas de cada um, os cuidados com o edital e modelos para usar na prática.','https://www.bidprobrasil.com.br/capa-ebook-financiados.jpg',false,false,472.15,0,'estruturado','bonus'),
('b7a1f0c1-5d2e-4c3a-9f10-000000e00297','E-book: Posse de Imóveis Arrematados, Mesmo Ocupados','O livro completo do workshop: como descobrir quem ocupa, pôr a posse na conta do lance, negociar, fechar o acordo por escrito e seguir pela Justiça, com modelos prontos.','https://www.bidprobrasil.com.br/capa-ebook-posse.jpg',false,false,282.15,0,'estruturado','bonus'),
('b7a1f0c1-5d2e-4c3a-9f10-000000e00498','E-book: Arrematar em Parceria e Prestar Assessoria','O livro completo do workshop: como arrematar em parceria com contrato claro e como prestar assessoria a investidores, com contas, roteiros e modelos.','https://www.bidprobrasil.com.br/capa-ebook-parceria.jpg',false,false,472.15,0,'estruturado','bonus')
on conflict (id) do nothing;

-- Não anunciar por e-mail: o divulgacao-cron avisa a base de todo produto novo ativo.
update public.app_config set value = (value::jsonb || '["b7a1f0c1-5d2e-4c3a-9f10-000000e00497","b7a1f0c1-5d2e-4c3a-9f10-000000e00297","b7a1f0c1-5d2e-4c3a-9f10-000000e00498"]'::jsonb)::text
 where key = 'divulgacao_nao_anunciar' and value not like '%000000e00497%';

-- Ativa só o livro que já tem os capítulos.
update public.ebooks_admin e set ativo = true
 where e.colecao = 'bonus' and (select count(*) from public.ebook_capitulos c where c.ebook_id = e.id) >= 10;

with par(curso, livro) as (values
  ('b7a1f0c1-5d2e-4c3a-9f10-000000000497'::uuid,'b7a1f0c1-5d2e-4c3a-9f10-000000e00497'),
  ('b7a1f0c1-5d2e-4c3a-9f10-000000000297','b7a1f0c1-5d2e-4c3a-9f10-000000e00297'),
  ('b7a1f0c1-5d2e-4c3a-9f10-000000000498','b7a1f0c1-5d2e-4c3a-9f10-000000e00498'))
update public.cursos_admin c set
  bonus_produtos = coalesce(c.bonus_produtos,'[]'::jsonb) || jsonb_build_array(jsonb_build_object('tipo','ebook','id',p.livro)),
  descricao = c.descricao || ' Acompanha o e-book completo do tema.'
  from par p where c.id = p.curso and not coalesce(c.bonus_produtos,'[]'::jsonb) @> jsonb_build_array(jsonb_build_object('id',p.livro));

update public.cursos_admin set bonus_produtos = bonus_produtos || '[{"tipo":"ebook","id":"b7a1f0c1-5d2e-4c3a-9f10-000000e00497"},{"tipo":"ebook","id":"b7a1f0c1-5d2e-4c3a-9f10-000000e00297"},{"tipo":"ebook","id":"b7a1f0c1-5d2e-4c3a-9f10-000000e00498"}]'::jsonb
 where id = '76a935f1-6a1c-4d87-bc20-33b1699db330' and not bonus_produtos @> '[{"id":"b7a1f0c1-5d2e-4c3a-9f10-000000e00497"}]';

-- Quem já tem o workshop recebe o livro dele, preso à mesma compra (o estorno leva junto).
insert into public.compras_produtos (user_id, produto_tipo, produto_id, valor, status, gateway, pago_em, via_bonus, origem_compra_id)
select distinct on (cp.user_id, b.id) cp.user_id, 'ebook', b.id, 0, 'ativo', 'bonus', now(), true, coalesce(cp.origem_compra_id, cp.id)
  from public.compras_produtos cp
  join public.cursos_admin c on c.id = cp.produto_id and c.id::text like 'b7a1f0c1-5d2e-4c3a-9f10-%'
  cross join lateral (select (x->>'id')::uuid id from jsonb_array_elements(c.bonus_produtos) x) b
 where cp.status = 'ativo' and cp.produto_tipo = 'curso'
   and not exists (select 1 from public.compras_produtos z where z.user_id = cp.user_id and z.produto_id = b.id and z.status = 'ativo');

-- Divisão da nota do workshop vendido sozinho: 95% livro, 5% vídeo. A emissão segue DESLIGADA (nf_emissao.ativo = false).
update public.app_config set value = jsonb_set(value::jsonb, '{composicoes}', (value::jsonb->'composicoes') || '{
  "curso:b7a1f0c1-5d2e-4c3a-9f10-000000000497":{"livro":472.15,"servico":24.85,"descricao":"Workshop gravado: imóveis de leilão financiados e parcelados"},
  "curso:b7a1f0c1-5d2e-4c3a-9f10-000000000297":{"livro":282.15,"servico":14.85,"descricao":"Workshop gravado: posse de imóveis arrematados"},
  "curso:b7a1f0c1-5d2e-4c3a-9f10-000000000498":{"livro":472.15,"servico":24.85,"descricao":"Workshop gravado: parceria e assessoria em leilão"}}'::jsonb)::text
 where key = 'nf_emissao';
