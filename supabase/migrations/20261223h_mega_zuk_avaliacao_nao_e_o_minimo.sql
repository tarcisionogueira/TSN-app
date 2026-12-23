-- 23/12: MEGA e ZUK gravavam o lance inicial também como avaliação quando o card mostrava uma praça só
-- (Mega: 3.890 de 5.610 lotes). Caso conferido: Araraquara x132314, card R$ 72.500, página "Valor de
-- Avaliação R$ 582.000,00". O coletor deixou de copiar (scripts/scraper-puppeteer.mjs, mapearMega e
-- scraperPortalZuk); a avaliação da Mega passa a vir da página do lote. A ZUK não publica avaliação.
--
-- Este gatilho devolvia a avaliação antiga sempre que a nova chegava vazia, e assim desfaria a correção:
-- a cópia do mínimo não é preservada (só para MEGA/ZUK, e só quando ela é igual ao mínimo).
create or replace function public.preservar_area_e_avaliacao()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if coalesce(new.area_m2, 0) = 0 and coalesce(old.area_m2, 0) > 0 then
    new.area_m2 := old.area_m2;
  end if;
  if coalesce(new.valor_avaliacao, 0) = 0 and coalesce(old.valor_avaliacao, 0) > 0
     and not (new.fonte in ('MEGA', 'ZUK')
              and old.valor_avaliacao = coalesce(new.valor_minimo, old.valor_minimo)) then
    new.valor_avaliacao := old.valor_avaliacao;
  end if;
  return new;
end;
$function$;

-- Lotes ATIVOS com a cópia: a avaliação fica vazia (o gatilho sanitiza_imovel_valores zera o desconto
-- de 0% que ela produzia). Na Mega, a próxima coleta lê a avaliação da página do lote.
-- Lotes encerrados ficam como estão: as métricas de resultado já ignoram avaliação = mínimo
-- (20261223d) e mexer neles dispararia os gatilhos de resultado à toa.
do $$
begin
  update public.imoveis_leilao
     set valor_avaliacao = null
   where ativo and fonte in ('MEGA', 'ZUK')
     and valor_avaliacao is not null and valor_avaliacao = valor_minimo;
end $$;
