-- ANÚNCIOS NO AR AGORA (29/12, dono: "o índice continua abrindo vários anúncios expirados").
-- Fora de Feira de Santana só 22 amostras tinham anúncio conferido. A tela passa a buscar, na hora da consulta, a
-- listagem pública do portal para a cidade/bairro. Tabela de cache (12 h), só do servidor. NÃO entra no cálculo do Índice.
create table if not exists public.indice_anuncio_vivo (
  url text primary key,
  req bigint,
  pedido_em timestamptz,
  status integer,
  motivo text,
  blocos jsonb,
  lido_em timestamptz
);
alter table public.indice_anuncio_vivo enable row level security;

create or replace function public.indice_anuncio_vivo_buscar(p_urls text[])
returns jsonb language plpgsql security definer set search_path to 'public', 'net' as $function$
declare v_url text; r public.indice_anuncio_vivo; h record; v jsonb := '[]'::jsonb; v_blocos jsonb; v_estado text;
begin
  foreach v_url in array coalesce(p_urls[1:4], '{}'::text[]) loop
    -- Só a listagem do portal que aceita leitura; nunca URL livre.
    if v_url !~ '^https://www\.chavesnamao\.com\.br/[a-z-]+/[a-z]{2}-[a-z0-9-]+/([a-z0-9-]+/)?$' then
      raise exception 'indice_anuncio_vivo_buscar: endereço não permitido';
    end if;
    insert into public.indice_anuncio_vivo (url) values (v_url) on conflict (url) do nothing;
    select * into r from public.indice_anuncio_vivo where url = v_url for update;
    v_estado := null;
    if r.req is not null then   -- pedido em andamento
      select x.status_code, x.error_msg, x.content into h from net._http_response x where x.id = r.req;
      if found then
        v_blocos := null;
        if h.status_code = 200 then
          select coalesce(jsonb_agg(split_part(substr(t.x, strpos(t.x, '>') + 1), '</script>', 1)), '[]'::jsonb) into v_blocos
            from regexp_split_to_table(coalesce(h.content, ''), '<script') t(x)
           where left(t.x, 200) like '%application/ld+json%' and t.x like '%RealEstateListing%';
        end if;
        update public.indice_anuncio_vivo set req = null, status = h.status_code, motivo = left(h.error_msg, 120),
               blocos = v_blocos, lido_em = now() where url = v_url returning * into r;
      elsif r.pedido_em > now() - interval '60 seconds' then
        v_estado := 'pendente';
      end if;
    end if;
    if v_estado is null then
      if r.req is null and r.status = 200 and r.lido_em > now() - interval '12 hours' then
        v_estado := 'pronto';
      elsif r.req is null and r.lido_em > now() - interval '15 minutes' then
        v_estado := 'falhou';
      else
        update public.indice_anuncio_vivo set req = public.pagina_pedir(v_url), pedido_em = now() where url = v_url;
        v_estado := 'pendente';
      end if;
    end if;
    v := v || jsonb_build_object('url', v_url, 'estado', v_estado, 'status', r.status, 'lido_em', r.lido_em,
                                 'blocos', case when v_estado = 'pronto' then r.blocos end);
  end loop;
  return v;
end $function$;
revoke execute on function public.indice_anuncio_vivo_buscar(text[]) from public, anon, authenticated;
grant execute on function public.indice_anuncio_vivo_buscar(text[]) to service_role;
