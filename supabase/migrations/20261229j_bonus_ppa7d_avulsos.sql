-- 29/12 (dono): os bônus da turma do PPA7D viram produtos avulsos, pelos preços da página; a turma leva todos.
-- Os encontros ao vivo ficam só na turma (não há gravação nem data para vender).
insert into public.cursos_admin (id, slug, titulo, subtitulo, descricao, emoji, cor, nivel, categoria, preco, gratuito, ativo, destaque, onboarding, ordem, comissao_pct, capa_url, cartao_parcelas, cartao_acrescimo_pct, garantia_dias, tem_dossie, concede_plano, concede_meses)
select v.id::uuid, v.slug, v.titulo, v.sub, v.descr, '🏠', '#0D63DB', 'Iniciante', 'Workshops', v.preco, false, true, false, false, v.ordem, p.comissao_pct, v.capa, p.cartao_parcelas, p.cartao_acrescimo_pct, 7, false, null, null
from (values
 ('b7a1f0c1-5d2e-4c3a-9f10-000000000497','imoveis-financiados','Como comprar imóveis de leilão financiados e parcelados','Workshop em vídeo: os três caminhos para comprar sem ter o valor inteiro na conta','Você não precisa ter o valor inteiro do imóvel parado na conta, mas parcelar muda a conta da operação. Neste workshop em vídeo você vê os três caminhos: o parcelamento do leilão judicial, o financiamento e o parcelamento nos leilões de bancos e o crédito buscado por fora. Vê também os cuidados com entrada, preferência do pagamento à vista e atraso, e o caso real de um terreno arrematado parcelado. Vídeo gravado, com acesso vitalício.',497,10,'https://www.bidprobrasil.com.br/capa-financiados.jpg'),
 ('b7a1f0c1-5d2e-4c3a-9f10-000000000297','posse-de-imoveis','Como tomar posse de imóveis arrematados, mesmo ocupados','Workshop em vídeo: quem ocupa, quanto custa e o caminho até a posse','Imóvel ocupado é uma etapa da operação, com prazo, custo e caminho. Neste workshop em vídeo você vê como descobrir quem ocupa antes do lance, como colocar a posse na conta, a negociação amigável e as três regras do acordo, os caminhos na justiça em cada tipo de leilão e o que nunca fazer. Vídeo gravado, com acesso vitalício.',297,11,'https://www.bidprobrasil.com.br/capa-posse.jpg'),
 ('b7a1f0c1-5d2e-4c3a-9f10-000000000498','parceria-e-assessoria','Arrematar em parceria e prestar assessoria a investidores','Aula em vídeo: arrematar sem todo o capital e ser remunerado pelo que você sabe','Dá para arrematar sem ter todo o capital sozinho? E dá para trabalhar com leilão sem usar o seu dinheiro? Na primeira parte, como arrematar em parceria: em nome de quem o imóvel fica, as três formas mais comuns e o que o contrato precisa responder. Na segunda, como prestar assessoria a quem tem capital mas não tem tempo, e ser remunerado por isso. Vídeo gravado, com acesso vitalício.',497,12,'https://www.bidprobrasil.com.br/capa-parceria.jpg')
) v(id, slug, titulo, sub, descr, preco, ordem, capa)
cross join (select * from public.cursos_admin where slug = 'ppa7d') p
on conflict (id) do nothing;

insert into public.aulas_admin (curso_id, modulo, titulo, descricao, video_url, duracao, gratis, ordem, materiais)
select n.id, 'Workshop', n.titulo, n.descricao, a.video_url, a.duracao, false, 0, '[]'::jsonb
from (values ('imoveis-financiados','%financiados e parcelados%'),('posse-de-imoveis','%tomar posse%'),('parceria-e-assessoria','%em parceria%')) m(slug, padrao)
join public.cursos_admin n on n.slug = m.slug
join public.cursos_admin p on p.slug = 'ppa7d'
join public.aulas_admin a on a.curso_id = p.id and a.modulo = 'Bônus' and a.titulo ilike m.padrao
where not exists (select 1 from public.aulas_admin x where x.curso_id = n.id);

insert into public.ebooks_admin (id, titulo, descricao, capa_url, arquivo_url, gratuito, ativo, preco, comissao_pct, tipo_conteudo, requer_cartao_bonus, destaque)
select 'b7a1f0c1-5d2e-4c3a-9f10-000000000197', 'Guia das primeiras 48 horas após a arrematação', 'Você arrematou. E agora? Um guia em PDF com o que fazer nas primeiras 48 horas depois da arrematação, para abrir no mesmo dia do leilão.',
  'https://www.bidprobrasil.com.br/capa-guia-48h-vertical.jpg', m->>'url', false, true, 197, 25, 'pdf', false, false
from public.aulas_admin a join public.cursos_admin p on p.id = a.curso_id and p.slug = 'ppa7d', jsonb_array_elements(a.materiais) m
where (m->>'so_bonus')::boolean limit 1
on conflict (id) do nothing;

-- A turma leva todos (mesma entrega dos livros); a compra normal segue sem bônus (bonus_so_oferta_desde).
update public.cursos_admin p set bonus_produtos = p.bonus_produtos || (select jsonb_agg(x) from (
    select jsonb_build_object('id', id, 'tipo', 'curso') x from public.cursos_admin where slug in ('imoveis-financiados','posse-de-imoveis','parceria-e-assessoria')
    union all select jsonb_build_object('id', id, 'tipo', 'ebook') from public.ebooks_admin where id = 'b7a1f0c1-5d2e-4c3a-9f10-000000000197') s)
where p.slug = 'ppa7d' and not p.bonus_produtos @> '[{"id":"b7a1f0c1-5d2e-4c3a-9f10-000000000197"}]'::jsonb;

-- Quem já comprou com direito aos bônus recebe os avulsos, para não ver à venda o que já é dele.
insert into public.compras_produtos (user_id, produto_tipo, produto_id, valor, status, gateway, pago_em, via_bonus, origem_compra_id)
select cp.user_id, b->>'tipo', (b->>'id')::uuid, 0, 'ativo', 'bonus', now(), true, cp.id
from public.compras_produtos cp join public.cursos_admin p on p.id = cp.produto_id and p.slug = 'ppa7d', jsonb_array_elements(p.bonus_produtos) b
where cp.status = 'ativo' and not cp.via_bonus and (cp.oferta_campanha is not null or cp.criado_em < p.bonus_so_oferta_desde) and b->>'id' like 'b7a1f0c1-%'
  and not exists (select 1 from public.compras_produtos x where x.user_id = cp.user_id and x.produto_id = (b->>'id')::uuid and x.status = 'ativo');

update public.regra_negocio set descricao = descricao || ' Bônus avulsos (dono, 29/12): workshops R$ 497 e R$ 297, aula de parceria R$ 497 e guia das 48 horas R$ 197 também são vendidos separados; encontros ao vivo só na turma.'
where chave = 'produto.oferta_campanha' and descricao not like '%Bônus avulsos%';
