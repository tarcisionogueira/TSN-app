-- #707 (15/12): a Meta entrega a resposta de número antigo SEM o nono dígito (55+DDD+8) e nós enviamos COM ele.
-- No lote 1, 12 das 30 pessoas que escreveram viraram uma SEGUNDA conversa, e a saída pedida nela não valeria para o
-- próximo lote (tudo comparava o telefone exato). Agora DDD + 8 finais (`wa_chave_tel`) é a identidade da pessoa.

create index if not exists wa_conversas_chave_idx on public.wa_conversas (public.wa_chave_tel(telefone));
create index if not exists wa_mensagens_chave_idx on public.wa_mensagens (public.wa_chave_tel(telefone), criado_em desc);
create index if not exists wa_lote_itens_chave_idx on public.wa_lote_itens (public.wa_chave_tel(telefone), enviado_em desc);

-- Telefone sob o qual a conversa desta pessoa já está gravada (ou o próprio, se não há conversa).
-- Só junta CELULAR (8 finais começando em 6-9): 55+DDD+3xxxxxxx sem o 9 é telefone fixo, outra pessoa.
-- Havendo as duas formas (acervo até 15/12), vale a que tem mensagem recebida mais nova.
create or replace function public.wa_tel_da_conversa(p_tel text)
returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce(
    (select c.telefone from wa_conversas c
      where p_tel ~ '^55\d{2}9?[6-9]\d{7}$' and c.telefone ~ '^55\d{2}9?[6-9]\d{7}$'
        and wa_chave_tel(c.telefone) = wa_chave_tel(p_tel)
      order by c.ultima_msg_deles_em desc nulls last, (c.telefone = p_tel) desc limit 1), p_tel);
$$;
revoke execute on function public.wa_tel_da_conversa(text) from public, anon, authenticated;
grant execute on function public.wa_tel_da_conversa(text) to service_role;

-- Porta única: conversa e mensagem novas caem na conversa que já existe, venham de onde vierem.
create or replace function public.wa_unifica_telefone()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  new.telefone := public.wa_tel_da_conversa(new.telefone);
  return new;
end $$;
revoke execute on function public.wa_unifica_telefone() from public, anon, authenticated;
create or replace trigger wa_conversas_a_unifica before insert on public.wa_conversas
  for each row execute function public.wa_unifica_telefone();
create or replace trigger wa_mensagens_a_unifica before insert on public.wa_mensagens
  for each row execute function public.wa_unifica_telefone();

-- Pediu para sair numa das formas = saiu nas duas (acervo com conversa dobrada).
create or replace function public.wa_optout_nas_duas()
returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  update wa_conversas set optout_em = new.optout_em
   where wa_chave_tel(telefone) = wa_chave_tel(new.telefone) and telefone <> new.telefone
     and telefone ~ '^55\d{2}9?[6-9]\d{7}$' and new.telefone ~ '^55\d{2}9?[6-9]\d{7}$'
     and optout_em is distinct from new.optout_em;
  return null;
end $$;
revoke execute on function public.wa_optout_nas_duas() from public, anon, authenticated;
create or replace trigger wa_conversas_optout_nas_duas after update of optout_em on public.wa_conversas
  for each row when (old.optout_em is distinct from new.optout_em) execute function public.wa_optout_nas_duas();

-- Público: equipe e quem saiu conferidos pela chave; a mesma pessoa cadastrada com e sem o 9 entra UMA vez.
create or replace function public.wa_publico(p_tipo text, p_campanha text default null::text)
returns table(telefone text, nome text, user_id uuid, origem text)
language sql stable security definer set search_path to 'public' as $function$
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
  ), ch as (select b.*, public.wa_chave_tel(b.t) k from base b where b.t is not null)
  select distinct on (ch.k) ch.t, nullif(trim(ch.nome), ''), ch.uid, ch.orig
    from ch
   where not exists (select 1 from equipe e where e.k = ch.k)
     and not exists (select 1 from saiu s where s.k = ch.k)
   order by ch.k, ch.prio, length(ch.t) desc;
$function$;

-- Demais funções: só a comparação muda. Trecho não encontrado = erro (não passa em silêncio).
do $mig$
declare
  r record; def text; nova text;
begin
  for r in select * from (values
    ('wa_contatos_buscar',    'c.telefone = a.tel',       'wa_chave_tel(c.telefone) = wa_chave_tel(a.tel)'),
    ('wa_disparos_lembretes', 'm.telefone = d.telefone',  'wa_chave_tel(m.telefone) = wa_chave_tel(d.telefone)'),
    ('wa_disparos_lembretes', 'c.telefone = d.telefone',  'wa_chave_tel(c.telefone) = wa_chave_tel(d.telefone)'),
    ('wa_disparos_enfileirar','c.telefone = en.tel',      'wa_chave_tel(c.telefone) = wa_chave_tel(en.tel)'),
    ('wa_disparos_enfileirar','m.telefone = en.tel',      'wa_chave_tel(m.telefone) = wa_chave_tel(en.tel)'),
    ('wa_lote_criar',         'i.telefone = x.telefone',  'wa_chave_tel(i.telefone) = wa_chave_tel(x.telefone)'),
    ('wa_publico_previa',     'i.telefone = x.telefone',  'wa_chave_tel(i.telefone) = wa_chave_tel(x.telefone)'),
    ('wa_painel_abordagens',  'x.telefone = t.telefone',  'wa_chave_tel(x.telefone) = wa_chave_tel(t.telefone)'),
    ('wa_painel_abordagens',  'x.telefone = i.telefone',  'wa_chave_tel(x.telefone) = wa_chave_tel(i.telefone)'),
    ('wa_campanhas_painel',   'x.telefone = i.telefone',  'wa_chave_tel(x.telefone) = wa_chave_tel(i.telefone)'),
    ('wa_campanhas_painel',   'w.telefone = i.telefone',  'wa_chave_tel(w.telefone) = wa_chave_tel(i.telefone)'),
    ('wa_campanhas_exportar', 'x.telefone = i.telefone',  'wa_chave_tel(x.telefone) = wa_chave_tel(i.telefone)'),
    ('wa_campanhas_exportar', 'w.telefone = i.telefone',  'wa_chave_tel(w.telefone) = wa_chave_tel(i.telefone)'),
    ('wa_janela_aberta',      'w.telefone = p_tel',       'w.telefone = public.wa_tel_da_conversa(p_tel)')
  ) v(f, de, para) loop
    select pg_get_functiondef(p.oid) into strict def from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = r.f;
    if position(r.para in def) > 0 then continue; end if;
    nova := replace(def, r.de, r.para);
    if nova = def then raise exception 'trecho não encontrado em %: %', r.f, r.de; end if;
    execute nova;
  end loop;
end $mig$;
