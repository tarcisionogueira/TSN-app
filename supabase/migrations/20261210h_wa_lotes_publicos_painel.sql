-- WhatsApp oficial: Nova conversa para uma pessoa, um PÚBLICO (lote) ou leads de terceiros, e o
-- painel de abordagens do período (10/12, dono).
--
-- LOTE: a tela escolhe modelo + público; a rota grava `wa_lotes` + um item por telefone, e o
-- whatsapp-disparos-cron (via api/_wa-lotes.js) envia aos poucos, em horário comercial. O item é a PROVA por pessoa (enviado,
-- pulado com motivo, falhou com o erro da Meta) — "mandei para 300" sem o item não se audita.
-- Só o servidor lê/escreve (RLS ligada, sem política).

create table if not exists public.wa_lotes (
  id            bigserial primary key,
  criado_por    uuid not null,
  criado_por_nome text,
  modelo        text not null,
  variaveis     jsonb not null default '[]'::jsonb,   -- valores fixos; {{1}} "nome" é trocado pelo de cada pessoa
  botao_url     text,
  publico       text not null,                        -- base · pagantes · homio · whatsapp
  publico_desc  text,
  total         int not null default 0,
  status        text not null default 'enviando' check (status in ('enviando', 'concluido', 'cancelado', 'pausado')),
  motivo_pausa  text,
  criado_em     timestamptz not null default now(),
  concluido_em  timestamptz
);
alter table public.wa_lotes enable row level security;

create table if not exists public.wa_lote_itens (
  id          bigserial primary key,
  lote_id     bigint not null references public.wa_lotes(id),
  telefone    text not null,
  nome        text,
  user_id     uuid,
  origem      text,
  status      text not null default 'pendente' check (status in ('pendente', 'enviado', 'pulado', 'falhou', 'cancelado')),
  motivo      text,
  wamid       text,
  enviado_em  timestamptz,
  unique (lote_id, telefone)
);
alter table public.wa_lote_itens enable row level security;
create index if not exists wa_lote_itens_pend on public.wa_lote_itens (lote_id, id) where status = 'pendente';
create index if not exists wa_lote_itens_tel on public.wa_lote_itens (telefone, enviado_em desc);

-- Telefone em 55 + DDD + número (o formato de wa_conversas). Nulo = não dá para enviar.
create or replace function public.wa_tel_norm(p text)
returns text language sql immutable as $$
  select case
    when d ~ '^55\d{10,11}$' then d
    when d ~ '^\d{10,11}$' then '55' || d
    else null end
  from (select regexp_replace(coalesce(p, ''), '\D', '', 'g') as d) x;
$$;

-- PÚBLICOS. Um telefone aparece UMA vez (a origem mais forte vence: cadastro > lead > conversa).
-- Fora sempre: quem pediu para sair (optout) e a equipe interna.
create or replace function public.wa_publico(p_tipo text, p_campanha text default null)
returns table (telefone text, nome text, user_id uuid, origem text)
language sql stable security definer
set search_path to 'public'
as $$
  with equipe as (select public.wa_tel_norm(telefone) t from perfis where role in ('admin', 'analista', 'advogado', 'consultor')),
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
     where p_tipo = 'homio' and (p_campanha is null or h.campanha = p_campanha)
    union all
    select c.telefone, c.nome, c.user_id, 'whatsapp', 3
      from wa_conversas c
     where p_tipo = 'whatsapp' and c.canal = 'oficial' and c.telefone ~ '^55\d{10,11}$'
  )
  select distinct on (b.t) b.t, nullif(trim(b.nome), ''), b.uid, b.orig
    from base b
   where b.t is not null
     and b.t not in (select t from equipe where t is not null)
     and not exists (select 1 from wa_conversas c where c.telefone = b.t and c.optout_em is not null)
   order by b.t, b.prio;
$$;
revoke execute on function public.wa_publico(text, text) from public, anon, authenticated;

-- Busca de UMA pessoa para a Nova conversa (nome, e-mail ou telefone), nas três origens.
create or replace function public.wa_contatos_buscar(p_termo text)
returns table (telefone text, nome text, email text, origem text, optout boolean)
language sql stable security definer
set search_path to 'public', 'auth'
as $$
  with q as (select trim(coalesce(p_termo, '')) t, regexp_replace(coalesce(p_termo, ''), '\D', '', 'g') d),
  achados as (
    select public.wa_tel_norm(p.telefone) tel, p.nome, u.email::text, 'cadastro:' || p.role orig, 1 prio
      from perfis p join auth.users u on u.id = p.id, q
     where length(q.t) >= 3 and p.telefone is not null
       and (p.nome ilike '%' || q.t || '%' or u.email ilike '%' || q.t || '%'
            or (length(q.d) >= 4 and regexp_replace(p.telefone, '\D', '', 'g') like '%' || q.d || '%'))
    union all
    select public.wa_tel_norm(h.telefone), h.nome, h.email, 'homio:' || h.campanha, 2
      from homio_leads h, q
     where length(q.t) >= 3
       and (h.nome ilike '%' || q.t || '%' or h.email ilike '%' || q.t || '%'
            or (length(q.d) >= 4 and regexp_replace(coalesce(h.telefone, ''), '\D', '', 'g') like '%' || q.d || '%'))
    union all
    select c.telefone, c.nome, null, 'whatsapp', 3
      from wa_conversas c, q
     where length(q.t) >= 3 and c.telefone ~ '^55\d{10,11}$'
       and (c.nome ilike '%' || q.t || '%' or (length(q.d) >= 4 and c.telefone like '%' || q.d || '%'))
  )
  select a.tel, a.nome, a.email, a.orig,
         exists (select 1 from wa_conversas c where c.telefone = a.tel and c.optout_em is not null)
    from (select distinct on (tel) * from achados where tel is not null order by tel, prio) a
   order by a.prio, a.nome
   limit 12;
$$;
revoke execute on function public.wa_contatos_buscar(text) from public, anon, authenticated;

-- PAINEL DE ABORDAGENS (só o dono/admin). Tudo do período, a partir do rastro real:
-- wa_mensagens (o que saiu e chegou pelo número), chamados_mensagens (quem da equipe escreveu),
-- wa_lote_itens (envios em lote) e perfis (cadastro pelo link da IA).
create or replace function public.wa_painel_abordagens(p_dias int default 30)
returns jsonb
language plpgsql stable security definer
set search_path to 'public'
as $$
declare
  ini timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_dias, 30), 365)));
  r jsonb;
begin
  if not public.eh_funcao('admin') then raise exception 'Apenas o dono do sistema'; end if;
  with m as (select * from wa_mensagens where coalesce(ocorrido_em, criado_em) >= ini),
  tpl as (select telefone, min(coalesce(ocorrido_em, criado_em)) em from m where tipo = 'template' group by 1),
  resp as (select t.telefone from tpl t where exists (select 1 from wa_mensagens x where x.telefone = t.telefone and x.autor = 'pessoa'
             and coalesce(x.ocorrido_em, x.criado_em) between t.em and t.em + interval '72 hours')),
  eq as (
    select cm.autor_id, max(cm.autor_nome) nome, count(*) msgs, count(distinct cm.chamado_id) conversas,
           count(*) filter (where cm.conteudo like '📋 Modelo%') modelos
      from chamados_mensagens cm
     where cm.criado_em >= ini and cm.autor_tipo = 'atendente' and cm.canal = 'whatsapp' and cm.autor_id is not null
     group by 1),
  -- primeira resposta humana: 1ª msg do cliente num chamado do período → 1ª do atendente depois dela
  pr as (
    select ch.atendente_id, extract(epoch from (
             (select min(a.criado_em) from chamados_mensagens a where a.chamado_id = ch.id and a.autor_tipo = 'atendente' and a.criado_em > c1.em)
             - c1.em)) / 60.0 minutos
      from chamados ch
      cross join lateral (select min(x.criado_em) em from chamados_mensagens x where x.chamado_id = ch.id and x.autor_tipo = 'cliente') c1
     where ch.canal = 'whatsapp' and ch.criado_em >= ini and c1.em is not null),
  conv as (select * from wa_conversas where criado_em >= ini)
  select jsonb_build_object(
    'dias', greatest(1, least(coalesce(p_dias, 30), 365)),
    'totais', jsonb_build_object(
      'conversas_novas', (select count(*) from conv),
      'vindas_de_anuncio', (select count(*) from conv where origem is not null),
      'pessoas_que_escreveram', (select count(distinct telefone) from m where autor = 'pessoa'),
      'mensagens_recebidas', (select count(*) from m where autor = 'pessoa'),
      'respostas_ia', (select count(*) from m where autor = 'ia'),
      'mensagens_equipe', (select count(*) from m where autor = 'equipe'),
      'modelos_enviados', (select count(*) from m where tipo = 'template'),
      'pessoas_abordadas_por_modelo', (select count(*) from tpl),
      'responderam_modelo_72h', (select count(*) from resp),
      'escaladas_humano', (select count(*) from wa_conversas where escalada_em >= ini),
      'pediram_para_sair', (select count(*) from wa_conversas where optout_em >= ini),
      'cadastros_link_ia', (select count(*) from perfis where mkt_utm_source = 'whatsapp' and mkt_utm_medium = 'ia' and created_at >= ini),
      'falhas_envio', (select count(*) from m where direcao = 'enviada' and status_entrega = 'failed')
    ),
    'por_atendente', coalesce((select jsonb_agg(jsonb_build_object(
        'nome', coalesce(e.nome, '—'), 'mensagens', e.msgs, 'conversas', e.conversas, 'modelos', e.modelos,
        'primeira_resposta_mediana_min', (select round(percentile_cont(0.5) within group (order by p.minutos)::numeric, 0) from pr p where p.atendente_id = e.autor_id and p.minutos is not null),
        'sem_resposta', (select count(*) from pr p where p.atendente_id = e.autor_id and p.minutos is null)
      ) order by e.msgs desc) from eq e), '[]'::jsonb),
    'conversas_sem_resposta_humana', (select count(*) from pr where minutos is null),
    'lotes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', l.id, 'modelo', l.modelo, 'publico', coalesce(l.publico_desc, l.publico), 'por', l.criado_por_nome,
        'status', l.status, 'criado_em', l.criado_em, 'total', l.total,
        'enviados', (select count(*) from wa_lote_itens i where i.lote_id = l.id and i.status = 'enviado'),
        'falhas', (select count(*) from wa_lote_itens i where i.lote_id = l.id and i.status = 'falhou'),
        'pendentes', (select count(*) from wa_lote_itens i where i.lote_id = l.id and i.status = 'pendente'),
        'responderam', (select count(*) from wa_lote_itens i where i.lote_id = l.id and i.status = 'enviado'
                          and exists (select 1 from wa_mensagens x where x.telefone = i.telefone and x.autor = 'pessoa' and x.criado_em > i.enviado_em))
      ) order by l.id desc) from (select * from wa_lotes where criado_em >= ini order by id desc limit 20) l), '[]'::jsonb),
    'por_dia', coalesce((select jsonb_agg(jsonb_build_object('dia', d, 'recebidas', rec, 'enviadas', env) order by d)
        from (select (coalesce(ocorrido_em, criado_em) at time zone 'America/Sao_Paulo')::date d,
                     count(*) filter (where autor = 'pessoa') rec, count(*) filter (where direcao = 'enviada') env
                from m group by 1) z), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke execute on function public.wa_painel_abordagens(int) from public, anon;
grant execute on function public.wa_painel_abordagens(int) to authenticated;
