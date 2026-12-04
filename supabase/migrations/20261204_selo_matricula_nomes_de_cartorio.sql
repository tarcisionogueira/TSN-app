-- 04/12 — O SELO DE MATRÍCULA NÃO RECONHECIA O NOME QUE O CARTÓRIO/LEILOEIRO USA.
-- calc_tem_matricula_doc só aceitava anexo com tipo '%matricula%' ou nome '%matr%'. O leiloeiro manda
-- "RGI Mat. 59962", "1-mat.-169368", "RI - MAT. n. 95.883", "CERTIDÃO INTEIRO TEOR", "Ônus Reais" com
-- tipo 'outro' — e o lote ficava sem selo: a tela recusava o relatório ("lote sem matrícula"), pedia ao
-- leiloeiro um documento que já temos e o cliente travava. Caso real: Onx (assessorada), lote MULLERLEIL
-- 7a2671c6, matrícula "5280415_..._Mat.pdf" chegou por e-mail em 02/12 20:20 e o lote seguiu bloqueado.
-- Medido em 04/12: 88 lotes ativos com documento de nome de matrícula e selo falso.
-- Nome que é EDITAL e só cita "Mat" (ex.: "..._Edital_..._Mat_29513") não conta, a menos que traga RGI.
-- O leitor do relatório decide pelo CONTEÚDO (tipoDocPorTexto, 24/11): o selo é só a porta.
create or replace function public.nome_parece_matricula(p_nome text)
returns boolean
language sql
immutable
set search_path to 'public'
as $function$
  select coalesce(p_nome, '') ~* 'matr|(^|[^a-z])mat([^a-z]|$)|inteiro.?teor|[oô]nus.?reais|(^|[^a-z])rgi([^a-z]|$)'
     and not (coalesce(p_nome, '') ~* 'edital' and coalesce(p_nome, '') !~* '(^|[^a-z])rgi([^a-z]|$)|matr')
$function$;

create or replace function public.calc_tem_matricula_doc(p_id uuid, p_link text, p_anexos jsonb, p_fonte text, p_estado text, p_fonte_id text)
 returns boolean
 language sql
 stable
 set search_path to 'public'
as $function$
  select
     (p_fonte ~* 'caixa|cef'
        and regexp_replace(coalesce(p_fonte_id,''), '\D', '', 'g') <> ''
        and length(trim(coalesce(p_estado,''))) = 2)
  or (public.doc_arquivo(p_link) and p_link !~* 'matricula\.asp')
  or exists (select 1 from jsonb_array_elements(coalesce(p_anexos, '[]'::jsonb)) x
              where (x->>'tipo' ilike '%matricula%' or public.nome_parece_matricula(x->>'nome'))
                and public.doc_arquivo(x->>'url'))
  or exists (select 1 from public.imovel_anexos a
              where a.imovel_id = p_id
                and (a.tipo ilike '%matricula%' or public.nome_parece_matricula(a.nome))
                and (public.doc_arquivo(a.url) or a.storage_path is not null));
$function$;

-- Recalcula só os defasados entre os ativos (o trigger só recalcula quando o lote é regravado).
update public.imoveis_leilao i
   set tem_matricula_doc = true
 where i.ativo and not i.tem_matricula_doc
   and public.calc_tem_matricula_doc(i.id, i.link_matricula, i.anexos, i.fonte, i.estado, i.fonte_id);
