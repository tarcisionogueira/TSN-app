-- 29/12: a página já mostra 05/01 e passou a usar outro grupo de WhatsApp. O Fred acompanha: grupo novo + link da página.
update public.app_config
   set value = (select jsonb_agg(case when l->>'campanha' = 'lanc-20270105' then l || jsonb_build_object(
     'grupo', 'https://chat.whatsapp.com/GZZVMlekOT03af25E1J2RJ',
     'link', 'https://lucreantesdearrematar.com.br/ppa7d?utm_source=whatsapp&utm_medium=ia&utm_campaign=ppa7d') else l end order by n)
     from jsonb_array_elements(value::jsonb) with ordinality t(l, n))::text
 where key = 'wa_lancamentos';
