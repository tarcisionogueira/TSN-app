-- Timeouts do Admin (05/12). Três funções do painel passavam dos 8 s do authenticated com o cache frio.

-- 1) admin_precisa_de_voce (270 chamadas, média 2 s) → fonte_regressao_pendente() (2,7 s) contava veículos expirados por
--    data_leilao, e o único índice de data em veiculos_leilao é parcial em `ativo`: varria a tabela (380 MB). Cobridor:
--    index-only scan, 6 ms. A função inteira de regressão caiu para ~250 ms; o rastro do monitor e do ritual usa a mesma.
create index if not exists veiculos_leilao_data_leilao_fonte_idx on public.veiculos_leilao (data_leilao) include (fonte);

-- 2) admin_marketing_buscas: conta imóveis ativos por cidade com lower(cidade) = lower(x), 10 cidades — sem índice na
--    expressão, cada uma varria ~37 mil entradas (230 ms frio cada).
create index if not exists idx_imoveis_ativo_lower_cidade on public.imoveis_leilao (lower(cidade)) where ativo;

-- 3) assertividade_ia_juridico: `i.id::text = v.imovel_id` impede o índice da PK → seq scan da imoveis_leilao inteira
--    (617 MB; 21,6 s frio medido em 05/12). imovel_id é text; o cast vai do lado do texto, protegido por regex para que
--    um id malformado vire "sem imóvel" (o left join já tratava assim) em vez de erro.
create or replace function public.assertividade_ia_juridico()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare r jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not coalesce(public.is_admin(), false) then
    raise exception 'acesso restrito ao administrador' using errcode = '42501';
  end if;
  with base as (
    select p.email_id, p.imovel_id, p.analise_id, p.lido_em, p.veredito_advogado, p.semaforo_ia,
           p.concordancia, p.divergencias, p.resumo_advogado, p.relatorio_pos_envio,
           case p.semaforo_ia when 'verde' then 0 when 'amarelo' then 1 when 'vermelho' then 2 end as s_ia,
           case p.veredito_advogado when 'favoravel' then 0 when 'com_ressalvas' then 1 when 'desfavoravel' then 2 end as s_adv
      from public.parecer_pre_leilao_lido p
     where p.analise_id is not null and p.concordancia is not null
  ), validos as (
    select b.*,
           case abs(s_ia - s_adv) when 0 then 100 when 1 then 50 else 0 end as nota_conclusao,
           round(0.5 * case abs(s_ia - s_adv) when 0 then 100 when 1 then 50 else 0 end + 0.5 * concordancia)::int as nota
      from base b
     where s_ia is not null and s_adv is not null
  )
  select jsonb_build_object(
    'indice',              (select round(avg(nota))::int from validos),
    'indice_conclusao',    (select round(avg(nota_conclusao))::int from validos),
    'indice_conteudo',     (select round(avg(concordancia))::int from validos),
    'pareceres',           (select count(*) from validos),
    'amostra_suficiente',  (select count(*) >= 5 from validos),
    'conclusao_igual',     (select count(*) filter (where s_ia = s_adv) from validos),
    'ia_mais_otimista',    (select count(*) filter (where s_ia < s_adv) from validos),
    'ia_mais_pessimista',  (select count(*) filter (where s_ia > s_adv) from validos),
    'divergencias_media',  (select round(avg(divergencias), 1) from validos),
    'sem_veredito',        (select count(*) from base where s_adv is null),
    'pendentes_avaliacao', (select count(*) from public.parecer_pre_leilao_lido p
                             where p.motivo in ('ok','sem_licao','sem_relatorio') and p.veredito_advogado is null),
    'ultimos', coalesce((select jsonb_agg(x order by x.lido_em desc) from (
        select v.lido_em, v.imovel_id, i.cidade, i.estado, v.semaforo_ia, v.veredito_advogado,
               v.concordancia, v.divergencias, v.nota, v.resumo_advogado, v.relatorio_pos_envio
          from validos v left join public.imoveis_leilao i
            on i.id = case when v.imovel_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                           then v.imovel_id::uuid end
         order by v.lido_em desc limit 10) x), '[]'::jsonb)
  ) into r;
  return r;
end;
$function$;

-- 4) /api/sitemap-leiloes · acervo_sitemap_parte (375 chamadas, média 18 s, máx. 44 s): `order by id offset/limit` sobre
--    os ativos lia o heap de TODOS (titulo) e ordenava em disco — 8,7 s frio para a última parte. Índice cobridor na ordem
--    = index-only scan sem sort: 0,3 s. (O endpoint também passou a devolver 404 sem banco quando SITEMAP_LOTES está
--    desligado; o índice é para o dia em que o flag voltar.) Aplicado como migração própria 20261205f no banco.
create index if not exists idx_imoveis_ativo_id_sitemap on public.imoveis_leilao (id) include (titulo, atualizado_em) where ativo;
