-- CAMPANHAS do WhatsApp oficial (10/12, dono: "uma aba do marketing para gerenciar essas campanhas" no app de
-- Atendimento — periodicidade, números e exportação). Campanha = modelo + público + quando (+ repetir a cada N
-- dias). Quando vence, `wa_campanhas_disparar()` (chamada pelo whatsapp-disparos-cron, sem cron novo) cria um
-- LOTE pelo mesmo `wa_lote_criar` — o público é recalculado a cada rodada e os filtros de repetição (mesmo
-- modelo 30 dias, qualquer lote 48 h) valem igual. Quem opera: dono, consultor e analista.
create table if not exists public.wa_campanhas (
  id              bigserial primary key,
  nome            text not null,
  modelo          text not null,
  variaveis       jsonb not null default '[]'::jsonb,
  botao_url       text,
  publico         text not null,
  campanha        text,                                  -- campanha Homio (filtro do público), opcional
  publico_desc    text,
  repetir_dias    int check (repetir_dias is null or repetir_dias between 1 and 90),
  proximo_em      timestamptz,                           -- null = não há próxima rodada
  ativa           boolean not null default true,
  criado_por      uuid,
  criado_por_nome text,
  criado_em       timestamptz not null default now(),
  atualizado_em   timestamptz not null default now()
);
alter table public.wa_campanhas enable row level security;  -- sem política: só o servidor escreve
alter table public.wa_lotes add column if not exists campanha_id bigint references public.wa_campanhas(id);
create index if not exists wa_lotes_campanha on public.wa_lotes (campanha_id);
create index if not exists wa_campanhas_vencidas on public.wa_campanhas (proximo_em) where ativa;

create or replace function public.pode_campanhas_wa() returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.eh_funcao('admin') or public.eh_funcao('consultor') or public.eh_funcao('analista');
$$;

-- Dispara as campanhas vencidas (uma rodada cada). Repetição: a próxima data anda de N em N dias a partir da
-- data marcada (mantém o horário escolhido); se o servidor ficou parado, pula as rodadas perdidas em vez de
-- disparar várias de uma vez.
create or replace function public.wa_campanhas_disparar() returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare c record; r jsonb; prox timestamptz; n int := 0; ids jsonb := '[]'::jsonb;
begin
  for c in select * from wa_campanhas where ativa and proximo_em is not null and proximo_em <= now()
           order by proximo_em for update skip locked loop
    r := public.wa_lote_criar(c.criado_por, c.criado_por_nome, c.modelo, c.variaveis, c.botao_url,
                              c.publico, c.campanha, coalesce(c.publico_desc, c.publico) || ' · campanha ' || c.nome);
    update wa_lotes set campanha_id = c.id where id = (r->>'id')::bigint;
    prox := null;
    if c.repetir_dias is not null then
      prox := c.proximo_em;
      while prox <= now() loop prox := prox + make_interval(days => c.repetir_dias); end loop;
    end if;
    update wa_campanhas set proximo_em = prox, ativa = (prox is not null), atualizado_em = now() where id = c.id;
    n := n + 1; ids := ids || jsonb_build_object('campanha', c.id, 'lote', r->'id', 'total', r->'total');
  end loop;
  return jsonb_build_object('disparadas', n, 'lotes', ids);
end $$;
revoke execute on function public.wa_campanhas_disparar() from public, anon, authenticated;

-- Tela de Campanhas: campanhas (agenda + números somados das rodadas) e os lotes do período (avulsos incluídos).
create or replace function public.wa_campanhas_painel(p_dias int default 30) returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare ini timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_dias, 30), 365))); r jsonb;
begin
  if not public.pode_campanhas_wa() then raise exception 'Apenas equipe de atendimento'; end if;
  with it as (
    select i.lote_id, i.status, i.telefone, i.enviado_em,
           (i.status = 'enviado' and exists (select 1 from wa_mensagens x where x.telefone = i.telefone and x.autor = 'pessoa' and x.criado_em > i.enviado_em and x.criado_em < i.enviado_em + interval '7 days')) respondeu,
           (i.status = 'enviado' and exists (select 1 from wa_conversas w where w.telefone = i.telefone and w.optout_em > i.enviado_em)) saiu,
           (select m.status_entrega from wa_mensagens m where m.wamid = i.wamid limit 1) entrega
      from wa_lote_itens i join wa_lotes l on l.id = i.lote_id
     where l.criado_em >= ini or l.campanha_id is not null),
  ml as (
    select lote_id, count(*) itens,
           count(*) filter (where status = 'enviado') enviados, count(*) filter (where status = 'pendente') pendentes,
           count(*) filter (where status = 'falhou') falhas, count(*) filter (where status = 'pulado') pulados,
           count(*) filter (where entrega in ('delivered', 'read')) entregues, count(*) filter (where entrega = 'read') lidos,
           count(*) filter (where respondeu) responderam, count(*) filter (where saiu) sairam
      from it group by 1)
  select jsonb_build_object(
    'dias', greatest(1, least(coalesce(p_dias, 30), 365)),
    'campanhas', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'nome', c.nome, 'modelo', c.modelo, 'variaveis', c.variaveis, 'botao_url', c.botao_url,
        'publico', c.publico, 'campanha', c.campanha, 'publico_desc', c.publico_desc,
        'repetir_dias', c.repetir_dias, 'proximo_em', c.proximo_em, 'ativa', c.ativa, 'por', c.criado_por_nome, 'criado_em', c.criado_em,
        'rodadas', (select count(*) from wa_lotes l where l.campanha_id = c.id),
        'enviados', coalesce((select sum(ml.enviados) from ml join wa_lotes l on l.id = ml.lote_id where l.campanha_id = c.id), 0),
        'entregues', coalesce((select sum(ml.entregues) from ml join wa_lotes l on l.id = ml.lote_id where l.campanha_id = c.id), 0),
        'lidos', coalesce((select sum(ml.lidos) from ml join wa_lotes l on l.id = ml.lote_id where l.campanha_id = c.id), 0),
        'responderam', coalesce((select sum(ml.responderam) from ml join wa_lotes l on l.id = ml.lote_id where l.campanha_id = c.id), 0),
        'sairam', coalesce((select sum(ml.sairam) from ml join wa_lotes l on l.id = ml.lote_id where l.campanha_id = c.id), 0),
        'falhas', coalesce((select sum(ml.falhas) from ml join wa_lotes l on l.id = ml.lote_id where l.campanha_id = c.id), 0)
      ) order by c.ativa desc, c.proximo_em nulls last, c.id desc) from wa_campanhas c), '[]'::jsonb),
    'lotes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', l.id, 'campanha_id', l.campanha_id, 'campanha', (select nome from wa_campanhas c where c.id = l.campanha_id),
        'modelo', l.modelo, 'publico', coalesce(l.publico_desc, l.publico), 'por', l.criado_por_nome,
        'status', l.status, 'motivo_pausa', l.motivo_pausa, 'criado_em', l.criado_em, 'concluido_em', l.concluido_em, 'total', l.total,
        'enviados', coalesce(ml.enviados, 0), 'pendentes', coalesce(ml.pendentes, 0), 'falhas', coalesce(ml.falhas, 0),
        'pulados', coalesce(ml.pulados, 0), 'entregues', coalesce(ml.entregues, 0), 'lidos', coalesce(ml.lidos, 0),
        'responderam', coalesce(ml.responderam, 0), 'sairam', coalesce(ml.sairam, 0)
      ) order by l.id desc) from (select * from wa_lotes where criado_em >= ini order by id desc limit 60) l
        left join ml on ml.lote_id = l.id), '[]'::jsonb)
  ) into r;
  return r;
end $$;
revoke execute on function public.wa_campanhas_painel(int) from public, anon;
grant execute on function public.wa_campanhas_painel(int) to authenticated;

-- Exportação (CSV na tela): um lote ou todas as rodadas de uma campanha.
create or replace function public.wa_campanhas_exportar(p_lote bigint default null, p_campanha bigint default null)
returns table (lote bigint, campanha text, modelo text, telefone text, nome text, origem text, status text, motivo text,
               enviado_em timestamptz, entrega text, respondeu boolean, pediu_sair boolean)
language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.pode_campanhas_wa() then raise exception 'Apenas equipe de atendimento'; end if;
  if p_lote is null and p_campanha is null then raise exception 'Informe o lote ou a campanha'; end if;
  return query
  select l.id, c.nome, l.modelo, i.telefone, i.nome, i.origem, i.status, i.motivo, i.enviado_em,
         (select m.status_entrega from wa_mensagens m where m.wamid = i.wamid limit 1),
         (i.status = 'enviado' and exists (select 1 from wa_mensagens x where x.telefone = i.telefone and x.autor = 'pessoa' and x.criado_em > i.enviado_em and x.criado_em < i.enviado_em + interval '7 days')),
         (i.status = 'enviado' and exists (select 1 from wa_conversas w where w.telefone = i.telefone and w.optout_em > i.enviado_em))
    from wa_lote_itens i join wa_lotes l on l.id = i.lote_id left join wa_campanhas c on c.id = l.campanha_id
   where (p_lote is not null and l.id = p_lote) or (p_campanha is not null and l.campanha_id = p_campanha)
   order by l.id, i.id;
end $$;
revoke execute on function public.wa_campanhas_exportar(bigint, bigint) from public, anon;
grant execute on function public.wa_campanhas_exportar(bigint, bigint) to authenticated;
