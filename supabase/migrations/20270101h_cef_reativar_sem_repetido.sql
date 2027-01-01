-- CEF: a importação da lista da Caixa não recoloca no ar o que saiu por ser REPETIDO (01/01/2027).
--
-- `reativar_imoveis_cef` religava todo lote que estava no CSV, inclusive o suprimido porque o mesmo imóvel já está
-- na página do leiloeiro (`gemeo_leiloeiro`) ou da Hasta (`gemeo_hasta`). Medido em 01/01: a importação devolveu
-- ~2.500 repetidos, que só saíram na limpeza diária (`monitor-fontes-cron`, 18h10 UTC). Como o celular importa às
-- 18h UTC e leva ~30 min, podia religá-los DEPOIS da limpeza, e eles ficavam no ar até o dia seguinte.
--
-- Quem devolve o repetido é `reconciliar_gemeos_*_cef`, quando o anúncio do leiloeiro sai. Ela não devolve lote com
-- data de leilão já passada; esse, se continua no CSV, segue voltando por aqui (o CSV da Caixa não traz data).
create or replace function public.reativar_imoveis_cef(p_fonte_ids text[])
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare n integer;
begin
  update imoveis_leilao
     set ativo = true, suprimido_motivo = null
   where fonte = 'CEF'
     and ativo = false
     and status = 'disponivel'
     and fonte_id = any (p_fonte_ids)
     and not (
       coalesce(suprimido_motivo, '') in ('gemeo_leiloeiro', 'gemeo_hasta')
       and (case when data_leilao ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
                 then substring(data_leilao, 1, 10)::date >= current_date
                 else true end)
     );
  get diagnostics n = row_count;
  return n;
end;
$function$;
