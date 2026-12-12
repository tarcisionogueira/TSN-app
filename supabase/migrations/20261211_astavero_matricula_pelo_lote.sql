-- Astavero (Baldissera e outros): PDF da pasta do LOTE gravado como "Documento" é a matrícula (11/12).
-- A API só dá o nome do arquivo. Desde o pregão de 20/11 a Baldissera sobe a matrícula com o nome do cartório
-- ("1555519529345-….pdf"), o coletor (scripts/lib/astavero-json.mjs) só reconhecia "matricula" no nome e a cobertura
-- caiu de 93% para 32%: o cliente ouvia "lote sem matrícula" com a matrícula publicada. Amostra aberta à mão: 7 de 7
-- eram matrícula. O coletor já foi corrigido (tipoAnexoAstavero); isto acerta o que está gravado, pela MESMA regra:
-- pasta anexos/<leiloeiro>/<leilão>/<lote>/ (lote ≠ leilão), PDF, nome que não se diz edital/laudo/regras/etc.
-- Só lotes ativos que ainda não têm nenhum anexo de matrícula. O selo tem_matricula_doc é recalculado pelo gatilho.
create function pg_temp.astavero_anexo_do_lote(x jsonb) returns boolean language sql immutable as $$
  select x->>'tipo' = 'outro'
     and x->>'url' ~ '/astavero/o/anexos/' and x->>'url' ~* '\.pdf(\?|$)'
     and (regexp_match(x->>'url', '/anexos/[^/]+/([^/]+)/([^/]+)/[^/]+$')) is not null
     and (regexp_match(x->>'url', '/anexos/[^/]+/([^/]+)/([^/]+)/[^/]+$'))[1]
         <> (regexp_match(x->>'url', '/anexos/[^/]+/([^/]+)/([^/]+)/[^/]+$'))[2]
     and (regexp_match(x->>'url', '[^/]+$'))[1] !~* 'edital|laudo|avalia|regra|regulament|planta|croqui|memorial|foto|vistoria|iptu|d[ée]bito|contrato|proposta'
$$;

with alvo as (
  select i.id
    from imoveis_leilao i
   where i.ativo and jsonb_typeof(i.anexos) = 'array'
     and not exists (select 1 from jsonb_array_elements(i.anexos) x where x->>'tipo' = 'matricula')
     and exists (select 1 from jsonb_array_elements(i.anexos) x where pg_temp.astavero_anexo_do_lote(x))
)
update imoveis_leilao i
   set anexos = (select jsonb_agg(case when pg_temp.astavero_anexo_do_lote(x)
                                       then x || jsonb_build_object('tipo', 'matricula', 'nome', 'Matrícula')
                                       else x end order by o)
                   from jsonb_array_elements(i.anexos) with ordinality as e(x, o)),
       link_matricula = coalesce(i.link_matricula,
                          (select x->>'url' from jsonb_array_elements(i.anexos) with ordinality as e(x, o)
                            where pg_temp.astavero_anexo_do_lote(x) order by o limit 1))
  from alvo
 where i.id = alvo.id;
