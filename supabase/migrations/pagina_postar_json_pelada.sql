-- 14/12 (MGL: Fernando, Jonas, Lucas). POST JSON pelo banco (pg_net) SEM cabeçalho de navegador.
-- A busca da plataforma Degrau/MGL é `POST /apiplugin/GetBusca/0/1/0` e, vinda de IP de datacenter, o IIS responde
-- 400 a quem manda User-Agent de navegador (o mesmo #292 das páginas) e 200 sem ele — medido em 14/12 pelo pg_net
-- (com UA: 400 nos três; sem UA: 200 com o JSON). `pagina_postar_json` manda o UA de Chrome de propósito (outras
-- fontes exigem), então esta é a irmã "pelada", como `pagina_pedir_pelada` é para o GET. Mesmas travas de destino.
create or replace function public.pagina_postar_json_pelada(p_url text, p_corpo jsonb)
 returns bigint
 language plpgsql
 security definer
 set search_path to 'public', 'extensions', 'net'
as $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'pagina_postar_json_pelada: só o coletor (service_role)';
  end if;
  if p_url is null or p_url !~* '^https://[a-z0-9.-]+\.[a-z]{2,}(:[0-9]+)?(/|\?|$)' then
    raise exception 'pagina_postar_json_pelada: URL inválida (só https com domínio público)';
  end if;
  if p_url ~* '^https://([^/]*\.)?(localhost|internal|local|supabase\.co|supabase\.in)(:[0-9]+)?(/|\?|$)' then
    raise exception 'pagina_postar_json_pelada: destino não permitido';
  end if;
  return net.http_post(
    url := p_url,
    body := coalesce(p_corpo, '{}'::jsonb),
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 60000);
end $function$;

revoke all on function public.pagina_postar_json_pelada(text, jsonb) from public, anon, authenticated;
grant execute on function public.pagina_postar_json_pelada(text, jsonb) to service_role;
