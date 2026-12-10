-- 10/12 (dono, depois da arena do WhatsApp):
--  (1) "Sempre direcionar a interação para o Romualdo": toda conversa de WhatsApp nasce DESIGNADA ao
--      atendente padrão (app_config 'wa_atendente_padrao' = id do perfil; o id fica no banco, não no repo).
--      Designar NÃO cala a IA: quem cala é o status 'em_atendimento'/'aguardando_atendente' (whatsapp-responder).
--      O atendente designado enxerga o chamado mesmo fora do escopo de segmento dele (políticas aditivas).
--  (2) Freios do número oficial: eventos da conta (qualidade do número, reclassificação e status de modelo)
--      e categoria de cobrança/código de erro de cada envio passam a ser GRAVADOS — antes chegavam e eram
--      descartados, e o silêncio parecia verde. `wa_saude()` resume tudo para o ritual 1b.

-- (1) Atendente padrão ----------------------------------------------------------------------------
insert into public.app_config (key, value, updated_at)
select 'wa_atendente_padrao', p.id::text, now()
  from public.perfis p
 where p.role = 'consultor' and p.nome ilike 'Romualdo%'
 order by p.created_at
 limit 1
on conflict (key) do nothing;

create or replace function public.wa_atendente_padrao()
returns table (id uuid, nome text)
language sql stable security definer set search_path = public as $$
  select p.id, coalesce(nullif(p.nome, ''), 'Atendente')
    from public.app_config c
    join public.perfis p on p.id::text = c.value
   where c.key = 'wa_atendente_padrao'
     and p.role in ('admin', 'analista', 'consultor', 'advogado')
   limit 1
$$;
revoke all on function public.wa_atendente_padrao() from public, anon, authenticated;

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
  select a.id, a.nome into at_id, at_nome from public.wa_atendente_padrao() a;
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
  -- Chamado aberto antes da designação (ou sem atendente) ganha o atendente padrão na próxima mensagem.
  update public.chamados
     set atualizado_em = now(),
         status = case when new.autor = 'pessoa' and status = 'saudacao' then 'aberto' else status end,
         atendente_id = coalesce(atendente_id, at_id),
         atendente_nome = case when atendente_id is null then at_nome else atendente_nome end
   where id = ch_id;
  return new;
end $$;

-- O atendente DESIGNADO alcança o chamado e as mensagens dele (políticas permissivas somam às consolidadas).
create policy chamados_atendente_designado_le on public.chamados
  for select to authenticated
  using (atendente_id = (select auth.uid()) and public.app_role() in ('analista', 'consultor', 'advogado'));
create policy chamados_atendente_designado_altera on public.chamados
  for update to authenticated
  using (atendente_id = (select auth.uid()) and public.app_role() in ('analista', 'consultor', 'advogado'))
  with check (atendente_id = (select auth.uid()) and public.app_role() in ('analista', 'consultor', 'advogado'));
create policy chamados_mensagens_atendente_designado_le on public.chamados_mensagens
  for select to authenticated
  using (exists (select 1 from public.chamados c where c.id = chamado_id and c.atendente_id = (select auth.uid()))
         and public.app_role() in ('analista', 'consultor', 'advogado'));
create policy chamados_mensagens_atendente_designado_insere on public.chamados_mensagens
  for insert to authenticated
  with check (exists (select 1 from public.chamados c where c.id = chamado_id and c.atendente_id = (select auth.uid()))
              and public.app_role() in ('analista', 'consultor', 'advogado'));

-- (2) Freios do número oficial ------------------------------------------------------------------
alter table public.wa_mensagens add column if not exists preco_categoria text;
alter table public.wa_mensagens add column if not exists erro_codigo integer;

create table if not exists public.wa_eventos_conta (
  id          bigserial primary key,
  campo       text not null,          -- ch.field da Meta (phone_number_quality_update, template_category_update...)
  chave       text,                   -- nome do modelo ou número, quando houver
  evento      text,                   -- event/new_category/new_quality_score resumido
  critico     boolean not null default false,
  detalhe     jsonb,
  recebido_em timestamptz not null default now()
);
create index if not exists wa_eventos_conta_recebido on public.wa_eventos_conta (recebido_em desc);
alter table public.wa_eventos_conta enable row level security;
create policy wa_eventos_conta_admin_le on public.wa_eventos_conta
  for select to authenticated using (public.app_role() = 'admin');

-- Resumo para o ritual 1b. Verde = qualidade GREEN (ou sem evento), 0 reclassificação, 0 modelo
-- rejeitado/pausado, falhas de envio baixas e nenhuma mensagem de pessoa esperando humano há > 30 min.
create or replace function public.wa_saude()
returns table (item text, valor text, detalhe text)
language sql stable security definer set search_path = public as $$
  select 'qualidade do numero',
         coalesce((select coalesce(e.detalhe->>'event', e.evento) from wa_eventos_conta e where e.campo = 'phone_number_quality_update' order by e.recebido_em desc limit 1), '(sem evento — nunca rebaixado)'),
         (select 'ultimo em ' || to_char(max(recebido_em) at time zone 'America/Sao_Paulo', 'DD/MM HH24:MI') from wa_eventos_conta where campo = 'phone_number_quality_update')
  union all
  select 'reclassificacoes 30d', count(*)::text, string_agg(coalesce(chave, '?') || ' -> ' || coalesce(evento, '?'), '; ')
    from wa_eventos_conta where campo = 'template_category_update' and recebido_em > now() - interval '30 days'
  union all
  select 'modelos rejeitados/pausados 30d', count(*)::text, string_agg(coalesce(chave, '?') || ' ' || coalesce(evento, '?'), '; ')
    from wa_eventos_conta where campo in ('message_template_status_update', 'message_template_quality_update') and critico
     and recebido_em > now() - interval '30 days'
  union all
  select 'envios com falha 7d', count(*)::text,
         string_agg(distinct coalesce(erro_codigo::text, 's/cod') || ': ' || coalesce(left(resposta_erro, 60), ''), '; ')
    from wa_mensagens where direcao = 'enviada' and status_entrega = 'failed' and criado_em > now() - interval '7 days'
  union all
  select 'envios por categoria 7d', coalesce(string_agg(cat || '=' || n, ' · '), '(nenhum)'), null
    from (select coalesce(preco_categoria, '(sem pricing)') cat, count(*) n from wa_mensagens
           where direcao = 'enviada' and criado_em > now() - interval '7 days' group by 1) x
  union all
  select 'pessoa esperando humano > 30 min', count(*)::text, string_agg(distinct ch.atendente_nome, ', ')
    from wa_conversas w
    join chamados ch on ch.id = w.chamado_id
   where ch.status in ('aberto', 'aguardando_atendente', 'em_atendimento')
     and w.ultima_msg_deles_em < now() - interval '30 minutes'
     and w.ultima_msg_deles_em > now() - interval '24 hours'
     and not exists (select 1 from wa_mensagens m where m.telefone = w.telefone and m.direcao = 'enviada'
                      and m.criado_em > w.ultima_msg_deles_em)
     -- com a IA ligada ela responde em segundos: 30 min sem envio = alguém esperando gente.
     and w.optout_em is null
$$;
revoke all on function public.wa_saude() from public, anon, authenticated;
