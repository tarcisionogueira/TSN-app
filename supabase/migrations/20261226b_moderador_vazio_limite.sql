-- 26/12: a repetição do mercado sem valor caiu de 4 para 2 e só vale por 48 h (regenerar-relatorios-cron). O moderador
-- contava como "pendente" linha que o cron não vai mais refazer.
do $m$
declare d text;
  antigo text := $a$coalesce(result->>'mercadoVazio','')='true' and coalesce(regen_tentativas,0) < 4)$a$;
  novo text := $n$coalesce(result->>'mercadoVazio','')='true' and coalesce(regen_tentativas,0) < 2 and created_at > now() - interval '48 hours')$n$;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'moderador_supervisao_aprendizado';
  if d is null or position(antigo in d) = 0 then raise exception 'trecho não encontrado'; end if;
  execute replace(d, antigo, novo);
end $m$;
