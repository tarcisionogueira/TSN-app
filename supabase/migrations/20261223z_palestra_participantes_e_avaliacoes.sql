-- PÚBLICO "QUEM PARTICIPOU DA PALESTRA" + AVALIAÇÕES (23/12, dono; pendência #777)
-- O modelo `evt_avaliacao_palestra` diz "Você participou da palestra em {{2}}": nenhum público existente separava quem
-- assistiu, e a data muda de pessoa para pessoa. A data viaja em wa_lote_itens.origem = 'palestra:AAAA-MM-DD'
-- (api/_wa-lotes.js troca {{2}} por ela). Os telefones entram direto no banco: este repositório é público.
-- Só o servidor lê (RLS sem política).
create table if not exists public.palestra_participantes (
  id bigint generated always as identity primary key,
  telefone text not null,
  chave text generated always as (public.wa_chave_tel(telefone)) stored,
  nome text,
  sessao date not null,
  minutos int,
  viu_oferta boolean not null default false,
  clicou_oferta boolean not null default false,
  criado_em timestamptz not null default now(),
  unique (chave, sessao)
);
alter table public.palestra_participantes enable row level security;

create table if not exists public.palestra_avaliacoes (
  id bigint generated always as identity primary key,
  modelo_wamid text not null unique,           -- o convite respondido: uma avaliação por convite
  telefone text not null,
  sessao date,
  nota text check (nota in ('muito_boa', 'regular', 'nao_gostei')),
  comentario text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table public.palestra_avaliacoes enable row level security;

create or replace function public.wa_publico(p_tipo text, p_campanha text default null)
 returns table(telefone text, nome text, user_id uuid, origem text)
 language sql stable security definer set search_path to 'public'
as $function$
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
    -- Quem esteve em mais de uma sessão entra uma vez, com a mais recente.
    select u.* from (
      select distinct on (pp.chave) public.wa_tel_norm(pp.telefone), pp.nome, null::uuid, 'palestra:' || pp.sessao::text, 4
        from palestra_participantes pp
       where p_tipo = 'palestra' and (p_campanha is null or pp.sessao::text = p_campanha)
       order by pp.chave, pp.sessao desc) u
  ), ch as (select b.*, public.wa_chave_tel(b.t) k from base b where b.t is not null)
  select distinct on (ch.k) ch.t, nullif(trim(ch.nome), ''), ch.uid, ch.orig
    from ch
   where not exists (select 1 from equipe e where e.k = ch.k)
     and not exists (select 1 from saiu s where s.k = ch.k)
   order by ch.k, ch.prio, length(ch.t) desc;
$function$;

create or replace function public.wa_publico_previa(p_publico text, p_campanha text, p_modelo text)
 returns jsonb language sql stable security definer set search_path to 'public'
as $function$
  select jsonb_build_object(
    'publico', count(*),
    'aptos', count(*) filter (where not exists (
       select 1 from wa_lote_itens i join wa_lotes l on l.id = i.lote_id
        where wa_chave_tel(i.telefone) = wa_chave_tel(x.telefone) and i.status = 'enviado'
          and ((l.modelo = p_modelo and i.enviado_em > now() - interval '30 days') or i.enviado_em > now() - interval '48 hours'))),
    'campanhas_homio', (select coalesce(jsonb_agg(jsonb_build_object('campanha', campanha, 'n', n) order by n desc), '[]'::jsonb)
                          from (select campanha, count(*) n from homio_leads group by 1) c),
    'sessoes_palestra', (select coalesce(jsonb_agg(jsonb_build_object('campanha', sessao, 'n', n) order by sessao desc), '[]'::jsonb)
                          from (select sessao, count(*) n from palestra_participantes group by 1) s)
  )
  from public.wa_publico(p_publico, p_campanha) x;
$function$;
