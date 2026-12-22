-- 22/12 (dono): isenção de honorário de cartório também por TELEFONE, para quem ainda não tem conta. A lista fica em
-- regra_negocio 'cartorio.isentos_honorario' -> 'telefones' (só dígitos, DDD + número, 10 ou 11 dígitos). Ao se cadastrar
-- com esse WhatsApp, a pessoa já sai isenta, sem ninguém precisar mexer. Os números moram só no banco (repo é público).
-- Compara os últimos 11 dígitos de perfis.telefone e do whatsapp do cadastro (ignora +55, espaços e traços).
create or replace function public.cartorio_isento_honorario(p_perfil uuid)
 returns boolean language sql stable set search_path to 'public' as $function$
  with r as (select valor from regra_negocio where chave = 'cartorio.isentos_honorario' and ativo)
  select p_perfil is null
      or exists (select 1 from r where r.valor->'perfis' ? p_perfil::text)
      or exists (
           select 1 from r, perfis p
            cross join lateral jsonb_array_elements_text(coalesce(r.valor->'telefones', '[]'::jsonb)) t(fone)
            where p.id = p_perfil
              and length(regexp_replace(t.fone, '\D', '', 'g')) >= 10
              and right(regexp_replace(coalesce(p.telefone, ''), '\D', '', 'g'), 11) = right(regexp_replace(t.fone, '\D', '', 'g'), 11))
      or (coalesce((select (valor->>'ativo')::boolean from regra_negocio where chave = 'cartorio.operacao_do_dono_isenta' and ativo), false)
          and exists (select 1 from perfis p where p.id = p_perfil and p.role = 'admin'));
$function$;
