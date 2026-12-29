-- 29/12 (dono): o convite do Fred explica para que serve o evento: gratuito, entender os leilões e conhecer a operação.
update public.app_config
   set value = (select jsonb_agg(case when l->>'campanha' = 'lanc-20270105' and l->>'oferta' not like '%O QUE É:%' then jsonb_set(l, '{oferta}', to_jsonb(
     replace(l->>'oferta', 'É a única data:', 'O QUE É: encontro para entender como os leilões de imóveis funcionam e conhecer a nossa operação; ninguém precisa comprar nada nem ter experiência. É a única data:'))) else l end order by n)
     from jsonb_array_elements(value::jsonb) with ordinality t(l, n))::text
 where key = 'wa_lancamentos';
