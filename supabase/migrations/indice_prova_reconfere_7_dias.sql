-- 29/12: anúncio CONFERIDO volta a ser conferido em 7 dias (eram 30, e a tela oferecia o botão durante todo esse tempo).
create or replace function public.indice_prova_pedir(p_lim integer default 50)
returns integer language plpgsql security definer set search_path to 'public', 'bastidor' as $function$
declare v_n integer := 0;
begin
  with alvo as (
    select distinct on (v.url) v.url, v.id, split_part(v.url, '/', 3) host
      from public.indice_amostra_indep v
      left join public.indice_link_prova p on p.url_hash = md5(v.url)
     where v.prova in ('link_proprio', 'conferido', 'nao_conferivel') and v.url ~ '^https://'
       -- ZAP e VivaReal recusam o servidor na página do anúncio: quem os renova é a listagem (indice_coleta_gravar).
       and (p.url_hash is null or p.verificado_em < now() - interval '30 days'
            or (p.estado = 'conferido' and p.verificado_em < now() - interval '7 days' and p.host !~ '(zapimoveis|vivareal)\.com\.br$'))
       and not exists (select 1 from bastidor.req b where b.tarefa = 'indice_prova' and b.extra = v.url)
     order by v.url
     limit greatest(1, least(p_lim, 100))
  ), ins as (
    insert into bastidor.req (req, lote_id, fonte, tarefa, extra)
    select public.pagina_pedir(a.url), a.id, a.host, 'indice_prova', a.url from alvo a
    returning 1
  )
  select count(*) into v_n from ins;
  return v_n;
end $function$;
