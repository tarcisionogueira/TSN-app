-- QUEM ATENDE CADA CONVERSA DO WHATSAPP (11/12, dono): "são situações distintas".
--  - Veio de CAMPANHA (lead da Homio/lançamento, disparo em lote, anúncio Clique-para-WhatsApp, convite da palestra)
--    → atendente padrão do WhatsApp (app_config.wa_atendente_padrao = Romualdo).
--  - Veio pelo botão do SITE ou já era contato → o dono (app_config.wa_atendente_direto).
-- O chamado nasce com esse atendente (wa_espelhar_no_chamado). Telefone é comparado por DDD + 8 últimos dígitos.

insert into public.app_config (key, value)
values ('wa_atendente_direto', '92c713f3-1f1a-4758-bab2-32e6c83da433')
on conflict (key) do nothing;

create or replace function public.wa_chave_tel(p text)
returns text language sql immutable as $$
  with d as (select regexp_replace(coalesce(p, ''), '\D', '', 'g') s),
       n as (select case when length(s) >= 12 and left(s, 2) = '55' then substr(s, 3) else s end s from d)
  select case when length(s) >= 10 then left(s, 2) || right(s, 8) end from n;
$$;

create or replace function public.wa_veio_de_campanha(p_tel text, p_texto text default null)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from wa_conversas c where c.telefone = p_tel and c.origem is not null)
      or exists (select 1 from homio_leads h where h.campanha <> 'whatsapp' and wa_chave_tel(h.telefone) = wa_chave_tel(p_tel))
      or exists (select 1 from wa_lote_itens i where wa_chave_tel(i.telefone) = wa_chave_tel(p_tel))
      or coalesce(p_texto, '') ~* '(palestra|convite|lan[cç]amento|arrematar em 7 dias)'
      or exists (select 1 from wa_mensagens m where m.telefone = p_tel and m.autor = 'pessoa'
                  and m.texto ~* '(palestra|convite|lan[cç]amento|arrematar em 7 dias)');
$$;

create or replace function public.wa_atendente_para(p_tel text, p_texto text default null)
returns table (id uuid, nome text) language sql stable security definer set search_path = public as $$
  select x.id, x.nome from (
    select a.id, a.nome, 1 ordem from public.wa_atendente_padrao() a where public.wa_veio_de_campanha(p_tel, p_texto)
    union all
    select p.id, coalesce(nullif(p.nome, ''), 'Atendente'), 2
      from public.app_config c join public.perfis p on p.id::text = c.value
     where c.key = 'wa_atendente_direto' and p.ativo and p.role in ('admin', 'analista', 'consultor', 'advogado')
       and not public.wa_veio_de_campanha(p_tel, p_texto)
    union all
    select a.id, a.nome, 3 from public.wa_atendente_padrao() a
  ) x order by x.ordem limit 1;
$$;

revoke all on function public.wa_veio_de_campanha(text, text) from public, anon, authenticated;
revoke all on function public.wa_atendente_para(text, text) from public, anon, authenticated;

create or replace function public.wa_espelhar_no_chamado()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c        public.wa_conversas%rowtype;
  ch_id    uuid;
  ch_st    text;
  rotulo   text;
  via      text;
  at_id    uuid;
  at_nome  text;
begin
  if new.chamado_msg_id is not null then return new; end if;
  select * into c from public.wa_conversas where telefone = new.telefone;
  if not found then return new; end if;
  if c.chamado_id is not null then
    select id, status into ch_id, ch_st from public.chamados where id = c.chamado_id;
  end if;
  -- 11/12: campanha → atendente padrão (Romualdo); site/contato → dono.
  select a.id, a.nome into at_id, at_nome from public.wa_atendente_para(new.telefone, case when new.autor = 'pessoa' then new.texto end) a;
  rotulo := coalesce(nullif(c.nome, ''), case when new.telefone like '%@%' then 'contato' else '+' || new.telefone end);
  via := case coalesce(new.canal, c.canal) when 'evolution' then 'WhatsApp (QR)' when 'oficial' then 'WhatsApp oficial' else 'WhatsApp' end;
  if ch_id is null or ch_st = 'finalizado' then
    insert into public.chamados (user_id, user_nome, titulo, status, canal, origem, segmento, atendente_id, atendente_nome, criado_em, atualizado_em)
    values (c.user_id, rotulo, left(via || ' · ' || rotulo, 80),
            case when new.autor = 'pessoa' then 'aberto' else 'saudacao' end,
            'whatsapp', 'whatsapp',
            case when c.user_id is not null then public.wa_segmento_do_usuario(c.user_id) end,
            at_id, at_nome,
            now(), now())
    returning id, status into ch_id, ch_st;
    update public.wa_conversas set chamado_id = ch_id where telefone = new.telefone;
  end if;
  insert into public.chamados_mensagens (chamado_id, autor_tipo, autor_nome, conteudo, canal, criado_em)
  values (ch_id,
          case new.autor when 'pessoa' then 'cliente' when 'ia' then 'ia' else 'atendente' end,
          case new.autor when 'pessoa' then rotulo when 'ia' then 'BidPro Assistente' else 'Equipe (celular)' end,
          coalesce(nullif(new.texto, ''), '[' || coalesce(new.tipo, 'mensagem') || ']'),
          'whatsapp', coalesce(new.ocorrido_em, now()));
  update public.chamados
     set atualizado_em = now(),
         status = case when new.autor = 'pessoa' and status = 'saudacao' then 'aberto' else status end,
         atendente_id = coalesce(atendente_id, at_id),
         atendente_nome = case when atendente_id is null then at_nome else atendente_nome end
   where id = ch_id;
  return new;
end $$;
