-- Promoção de R$ 1 só por tráfego e e-mail (dono, 01/01/2027): no WhatsApp ela só poderia ir como marketing.
-- 1) iniciar a campanha abre o lote da oferta e não cria mais envio de WhatsApp;
-- 2) o e-mail deixa de pular quem conversou no WhatsApp nos últimos 30 dias (essas pessoas receberiam por lá).
create or replace function public.campanha_r1_iniciar(p_dias integer default 7)
 returns jsonb language plpgsql set search_path to 'public'
as $function$
declare v links_promo%rowtype;
begin
  if coalesce(auth.role(), '') <> 'service_role' and current_user not in ('postgres', 'supabase_admin') then
    raise exception 'campanha_r1_iniciar: só o servidor';
  end if;
  select * into v from links_promo where so_primeira_vez;
  if not found then raise exception 'a oferta do primeiro mês não existe'; end if;
  if not (v.ativo and v.validade_ate > now() and v.lote_esgotado_em is null) then
    perform public.oferta_entrada_abrir_lote((now() at time zone 'America/Sao_Paulo')::date + p_dias);
    select * into v from links_promo where id = v.id;
  end if;
  return jsonb_build_object('codigo', v.codigo, 'vagas', v.lote_vagas, 'validade_ate', v.validade_ate);
end $function$;

create or replace function public.campanha_r1_publico(p_canal text)
 returns table(user_id uuid, nome text, email text, telefone text, pontos integer)
 language plpgsql stable set search_path to 'public'
as $function$
begin
  if coalesce(auth.role(), '') <> 'service_role' and current_user not in ('postgres', 'supabase_admin') then
    raise exception 'campanha_r1_publico: só o servidor';
  end if;
  return query
  with livres as (
    select p.id, p.nome n, lower(u.email) e, public.wa_chave_tel(p.telefone) k, u.last_sign_in_at visto
      from perfis p join auth.users u on u.id = p.id
     where p.ativo and p.role = 'explorador' and p.plano_pago_em is null and p.role_anterior is null
       and p.id::text not in (select x->>'id' from app_config, jsonb_array_elements(value::jsonb) x where key = 'contas_teste')
       and not exists (select 1 from mp_pagamentos m where m.user_id = p.id and m.status = 'approved' and m.plano_key ~ '^(top2|clube|assessorado|combo)')
       and not exists (select 1 from promo_plano_uso s where s.user_id = p.id or s.cpf_hash = p.cpf_hash)
  ), conversa as (
    select distinct on (l.id) l.id, c.telefone t, c.ultima_msg_deles_em ult
      from livres l join wa_conversas c on c.canal = 'oficial' and (c.user_id = l.id or public.wa_chave_tel(c.telefone) = l.k)
     where c.telefone ~ '^55\d{10,11}$' and c.ultima_msg_deles_em > now() - interval '30 days'
       and not exists (select 1 from wa_conversas o where o.optout_em is not null and public.wa_chave_tel(o.telefone) = public.wa_chave_tel(c.telefone))
     order by l.id, c.ultima_msg_deles_em desc
  )
  select l.id, l.n, l.e, c.t,
         (coalesce(l.visto > now() - interval '30 days', false)::int * 20
          + (exists (select 1 from emails_log g where g.user_id = l.id and g.clicado_em > now() - interval '60 days'))::int * 15)::int
    from livres l left join conversa c on c.id = l.id
   where (p_canal = 'whatsapp' and c.id is not null)
      or (p_canal = 'email' and l.e is not null
          and not exists (select 1 from wa_lote_itens i join wa_lotes w on w.id = i.lote_id where w.modelo = 'pro_primeiro_mes' and i.status = 'enviado' and i.user_id = l.id)
          and exists (select 1 from emails_log g where g.user_id = l.id and g.aberto_em > now() - interval '60 days')
          and not exists (select 1 from emails_supressao s where s.suprimido and lower(s.destinatario) = l.e)
          and not exists (select 1 from alertas_email a where a.user_id = l.id and a.ativo = false)
          and not exists (select 1 from emails_fila f where f.user_id = l.id and f.tipo = 'campanha_pro_r1')
          and not exists (select 1 from emails_log g where g.user_id = l.id and g.tipo = 'campanha_pro_r1'))
   order by 5 desc;
end $function$;
