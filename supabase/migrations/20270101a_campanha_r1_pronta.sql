-- 01/01/2027 (dono): campanha "Investidor Pro por R$ 1 no primeiro mês" pronta para começar, sem ligar nada.
-- Começar (só com ok do dono): select public.campanha_r1_iniciar(7);  → abre a oferta e cria o lote do WhatsApp.
-- Depois, o e-mail: /api/campanha-r1-enfileirar (com ?seco=1 só conta).

-- Quem recebe: conta gratuita que nunca assinou (mesma regra de promo_plano_preco). O e-mail não repete quem é do WhatsApp.
create or replace function public.campanha_r1_publico(p_canal text)
 returns table(user_id uuid, nome text, email text, telefone text, pontos integer)
 language plpgsql stable security invoker set search_path to 'public' as $function$  -- invoker: com definer, current_user é o dono e a trava não barra ninguém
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
      or (p_canal = 'email' and c.id is null and l.e is not null
          and not exists (select 1 from wa_lote_itens i join wa_lotes w on w.id = i.lote_id where w.modelo = 'pro_primeiro_mes' and i.status = 'enviado' and i.user_id = l.id)
          and exists (select 1 from emails_log g where g.user_id = l.id and g.aberto_em > now() - interval '60 days')
          and not exists (select 1 from emails_supressao s where s.suprimido and lower(s.destinatario) = l.e)
          and not exists (select 1 from alertas_email a where a.user_id = l.id and a.ativo = false)
          and not exists (select 1 from emails_fila f where f.user_id = l.id and f.tipo = 'campanha_pro_r1')
          and not exists (select 1 from emails_log g where g.user_id = l.id and g.tipo = 'campanha_pro_r1'))
   order by 5 desc;
end $function$;

-- wa_publico ganha o público 'entrada_r1'; o resto é igual ao que estava no ar.
CREATE OR REPLACE FUNCTION public.wa_publico(p_tipo text, p_campanha text DEFAULT NULL::text)
 RETURNS TABLE(telefone text, nome text, user_id uuid, origem text)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  with equipe as (select public.wa_chave_tel(telefone) k from perfis where role in ('admin', 'analista', 'advogado', 'consultor')),
  saiu as (select public.wa_chave_tel(c.telefone) k from wa_conversas c where c.optout_em is not null),
  base as (
    select public.wa_tel_norm(p.telefone) t, p.nome, p.id uid, 'cadastro:' || p.role orig, 1 prio
      from perfis p
     where p_tipo in ('base', 'pagantes') and p.ativo
       and p.role not in ('admin', 'analista', 'advogado', 'consultor')
       and (p_tipo = 'base' or p.role in ('top2', 'assessorado', 'clube'))
       and p.id::text not in (select e->>'id' from app_config, jsonb_array_elements(value::jsonb) e where key = 'contas_teste')
    union all
    select public.wa_tel_norm(h.telefone), h.nome, h.user_id, 'homio:' || h.campanha, 2
      from homio_leads h
     where p_tipo = 'homio' and h.campanha <> 'whatsapp'
       and coalesce(h.utm->>'utm_medium', '') not in ('ia', 'ctwa', 'fila')
       and (p_campanha is null or h.campanha = p_campanha)
    union all
    select c.telefone, c.nome, c.user_id, 'whatsapp', 3
      from wa_conversas c
     where p_tipo = 'whatsapp' and c.canal = 'oficial' and c.telefone ~ '^55\d{10,11}$'
    union all
    select u.* from (
      select distinct on (pp.chave) public.wa_tel_norm(pp.telefone), pp.nome, null::uuid, 'palestra:' || pp.sessao::text, 4
        from palestra_participantes pp
       where p_tipo = 'palestra' and (p_campanha is null or pp.sessao::text = p_campanha)
       order by pp.chave, pp.sessao desc) u
    union all
    select r.telefone, r.nome, r.user_id, 'entrada_r1', 5 from public.campanha_r1_publico('whatsapp') r where p_tipo = 'entrada_r1'
  ), ch as (select b.*, public.wa_chave_tel(b.t) k from base b where b.t is not null)
  select distinct on (ch.k) ch.t, nullif(trim(ch.nome), ''), ch.uid, ch.orig
    from ch
   where not exists (select 1 from equipe e where e.k = ch.k)
     and not exists (select 1 from saiu s where s.k = ch.k)
   order by ch.k, ch.prio, length(ch.t) desc;
$function$;

-- Abre a oferta por p_dias e cria o lote. O lote só sai em horário comercial e com o modelo aprovado.
create or replace function public.campanha_r1_iniciar(p_dias integer default 7) returns jsonb
language plpgsql security invoker set search_path to 'public' as $function$
declare v_cod text; v_por uuid; v_nome text; v_lote jsonb;
begin
  if exists (select 1 from wa_lotes where modelo = 'pro_primeiro_mes' and status <> 'cancelado' and criado_em > now() - interval '30 days') then
    raise exception 'a campanha do primeiro mês já começou há menos de 30 dias';
  end if;
  v_cod := public.oferta_entrada_abrir(p_dias);
  if v_cod is null then raise exception 'a oferta não abriu (dias de 1 a 60)'; end if;
  select l.criado_por, p.nome into v_por, v_nome from links_promo l left join perfis p on p.id = l.criado_por where l.codigo = v_cod;
  v_lote := public.wa_lote_criar(v_por, v_nome, 'pro_primeiro_mes',
    jsonb_build_array('Investidor', to_char((now() at time zone 'America/Sao_Paulo')::date + p_dias, 'DD/MM')),
    null, 'entrada_r1', null, 'Contas gratuitas que falaram no WhatsApp nos últimos 30 dias · Investidor Pro por R$ 1');
  return jsonb_build_object('codigo', v_cod, 'lote', v_lote);
end $function$;
