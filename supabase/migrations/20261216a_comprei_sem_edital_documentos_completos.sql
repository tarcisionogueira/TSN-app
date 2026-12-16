-- 16/12: venda direta da PGFN (fonte COMPREI) não tem edital; as regras são o próprio anúncio. Exigir edital deixava
-- documentos_aguardando sem pronto_em para sempre, mesmo com a matrícula anexada (Leandro, lote de Balneário Gaivota:
-- matrícula anexada em 14/12, relatório nunca gerado, cliente sem notícia). Para COMPREI, a matrícula basta.
create or replace function public.documentos_lote_completos(p_imovel uuid)
 returns boolean
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  select (coalesce(i.tem_matricula_doc, false)
            or exists (select 1 from imovel_anexos a where a.imovel_id = p_imovel and a.tipo = 'matricula'))
     and (coalesce(i.tem_edital_doc, false)
            or i.fonte = 'COMPREI'
            or exists (select 1 from imovel_anexos a where a.imovel_id = p_imovel and a.tipo in ('edital', 'regras_venda', 'regras')))
    from imoveis_leilao i where i.id = p_imovel
$function$;

-- os que já esperavam com a matrícula no lote
select public.documentos_aguardando_marcar_pronto(d.imovel_id)
  from (select distinct imovel_id from documentos_aguardando d join imoveis_leilao i on i.id = d.imovel_id
         where d.pronto_em is null and i.fonte = 'COMPREI') d;
