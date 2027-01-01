-- 01/01/2027 (dono): "todo webinário terá os mesmos bônus". Condição de R$ 997 das aulas de 12, 19 e 26/01: abre às 20h da terça e
-- fecha às 23h59 da quinta (Brasília), só para quem participou. Idempotente: oferta_da_palestra devolve a que já existe.
do $d$ begin
  perform public.oferta_da_palestra(d) from unnest(array['2027-01-12 23:00:00+00', '2027-01-19 23:00:00+00', '2027-01-26 23:00:00+00']::timestamptz[]) d;
end $d$;
update public.regra_negocio set descricao = descricao || ' Todo webinário tem a mesma oferta e os mesmos bônus (dono, 01/01/2027).'
 where chave = 'produto.oferta_campanha' and descricao not like '%os mesmos bônus (dono%';
