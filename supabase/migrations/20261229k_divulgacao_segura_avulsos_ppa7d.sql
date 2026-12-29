-- 29/12: o divulgacao-cron anuncia todo produto novo à base; os avulsos do PPA7D ficam de fora até o dono decidir (tirar o id da lista libera).
insert into public.app_config (key, value)
select 'divulgacao_nao_anunciar', '["b7a1f0c1-5d2e-4c3a-9f10-000000000497","b7a1f0c1-5d2e-4c3a-9f10-000000000297","b7a1f0c1-5d2e-4c3a-9f10-000000000498","b7a1f0c1-5d2e-4c3a-9f10-000000000197"]'
where not exists (select 1 from public.app_config where key = 'divulgacao_nao_anunciar');

do $do$
declare d text; n text;
begin
  select pg_get_functiondef(oid) into d from pg_proc where proname = 'divulgacao_candidatos' and pronamespace = 'public'::regnamespace;
  if d like '%divulgacao_nao_anunciar%' then return; end if;
  n := replace(d, 'join produtos pr on true
   where ', 'join produtos pr on true
   where not exists (select 1 from app_config ac, jsonb_array_elements_text(ac.value::jsonb) x
                      where ac.key = ''divulgacao_nao_anunciar'' and x = pr.id::text)
     and ');
  if n = d then raise exception 'trecho nao encontrado em divulgacao_candidatos'; end if;
  execute n;
end $do$;
