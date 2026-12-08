-- ACOMPANHAMENTO REAL DAS AULAS (08/12, PPA7D).
--
-- Até aqui a aula só era "concluída" por dois caminhos: o fim do vídeo no YouTube ou o botão manual.
-- Nenhum dos dois diz QUANTO a pessoa assistiu: pular para o fim conta igual a assistir tudo. Agora o
-- player (Bunny) manda os TRECHOS que tocaram de verdade, e o servidor soma a união deles — pulo não
-- conta, rever o mesmo trecho não conta duas vezes.
--
-- Os limites (90% conclui, 50% metade, <70% no fim = pulou, 48 h = parado) são DADO, em
-- `regra_negocio` chave 'curso.assistir_corretamente', lidos pelas duas funções que os aplicam.

-- ── 1. Regra de negócio ────────────────────────────────────────────────────────────────────────────
insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values (
  'curso.assistir_corretamente',
  jsonb_build_object(
    'concluir_pct', 90, 'metade_pct', 50, 'pulou_max_pct', 70, 'parado_horas', 48,
    'cursos_acompanhados', jsonb_build_array('76a935f1-6a1c-4d87-bc20-33b1699db330')
  ),
  'Aula concluída = 90% ASSISTIDO de verdade (soma dos trechos que tocaram, sem contar pulos). '
  || 'Situações: começou (<50%), na metade (50–89%), concluiu (>=90%), pulou (chegou ao fim com <70%). '
  || 'Parado = 48 h sem assistir com o curso incompleto (só nos cursos de cursos_acompanhados); sai quando o aluno volta.',
  array['aula_registrar_trechos', 'curso_marcar_parados'],
  true
)
on conflict (chave) do update
  set valor = excluded.valor, descricao = excluded.descricao,
      aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

-- ── 2. Tabelas ─────────────────────────────────────────────────────────────────────────────────────
-- Por aluno × aula: os trechos vistos (já unidos), a duração que o player informou e a situação.
create table if not exists public.aula_assistida (
  user_id          uuid not null references auth.users(id) on delete cascade,
  aula_id          uuid not null references public.aulas_admin(id) on delete cascade,
  curso_id         uuid not null,
  trechos          jsonb not null default '[]'::jsonb,   -- [[inicio_seg, fim_seg], ...] unidos e ordenados
  duracao_seg      numeric,
  segundos_vistos  numeric not null default 0,
  pct              numeric not null default 0,           -- 0–100, % REAL assistido
  chegou_fim       boolean not null default false,
  situacao         text not null default 'comecou'
                   check (situacao in ('comecou', 'metade', 'concluiu', 'pulou')),
  iniciada_em      timestamptz not null default now(),
  concluida_em     timestamptz,
  ultima_atividade timestamptz not null default now(),
  primary key (user_id, aula_id)
);
create index if not exists aula_assistida_curso_idx on public.aula_assistida (curso_id, user_id);

-- Por aluno × curso: o que precisa PERSISTIR entre dias (parado desde quando, concluiu quando).
create table if not exists public.curso_aluno (
  user_id          uuid not null references auth.users(id) on delete cascade,
  curso_id         uuid not null references public.cursos_admin(id) on delete cascade,
  ultima_atividade timestamptz,
  parado_desde     timestamptz,
  concluido_em     timestamptz,
  atualizado_em    timestamptz not null default now(),
  primary key (user_id, curso_id)
);

-- Fila de MUDANÇAS de situação. Quem consome é a sincronia com a Homio (etiquetas/campos); ter a fila
-- desde já evita reconstruir o histórico depois. `homio_enviado_em` nulo = ainda não foi.
create table if not exists public.curso_aluno_evento (
  id               bigserial primary key,
  user_id          uuid not null references auth.users(id) on delete cascade,
  curso_id         uuid not null,
  aula_id          uuid,
  aula_ordem       int,          -- N da aula (1..7) para a etiqueta ppa7d-aN-*
  evento           text not null check (evento in
                   ('aula_iniciou', 'aula_concluiu', 'aula_pulou', 'parado', 'voltou', 'curso_concluiu')),
  criado_em        timestamptz not null default now(),
  homio_enviado_em timestamptz,
  homio_erro       text
);
create index if not exists curso_aluno_evento_pendente_idx
  on public.curso_aluno_evento (criado_em) where homio_enviado_em is null;

alter table public.aula_assistida     enable row level security;
alter table public.curso_aluno        enable row level security;
alter table public.curso_aluno_evento enable row level security;

-- Leitura: o aluno vê o que é dele, a equipe vê tudo. ESCRITA só pelas funções abaixo (sem política
-- de insert/update): senão o aluno poderia gravar 100% direto pela API.
create policy "aluno le o proprio, equipe le tudo" on public.aula_assistida
  for select using ((select auth.uid()) = user_id or public.eh_equipe());
create policy "aluno le o proprio, equipe le tudo" on public.curso_aluno
  for select using ((select auth.uid()) = user_id or public.eh_equipe());
create policy "equipe le" on public.curso_aluno_evento
  for select using (public.eh_equipe());

-- ── 3. União de trechos ────────────────────────────────────────────────────────────────────────────
-- Recebe [[a,b],...] em qualquer ordem, com sobreposição, e devolve a união ordenada. Buracos de até
-- 1 s viram contínuo (o player avisa o tempo a cada ~250 ms; um aviso perdido não é pulo).
create or replace function public.trechos_unir(p jsonb)
returns jsonb language sql immutable set search_path = public as $$
  with t as (
    select (e->>0)::numeric a, (e->>1)::numeric b
      from jsonb_array_elements(coalesce(p, '[]'::jsonb)) e
     where jsonb_typeof(e) = 'array' and (e->>1)::numeric > (e->>0)::numeric
  ),
  s as (
    select a, b, max(b) over (order by a, b rows between unbounded preceding and 1 preceding) prev_max from t
  ),
  g as (
    select a, b, sum(case when prev_max is null or a > prev_max + 1 then 1 else 0 end) over (order by a, b) grp from s
  )
  select coalesce(jsonb_agg(jsonb_build_array(round(mn, 1), round(mx, 1)) order by mn), '[]'::jsonb)
    from (select min(a) mn, max(b) mx from g group by grp) x
$$;

-- ── 4. Registro dos trechos (chamado pelo player a cada ~10 s) ─────────────────────────────────────
create or replace function public.aula_registrar_trechos(
  p_aula uuid, p_trechos jsonb, p_duracao numeric, p_chegou_fim boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_user   uuid := auth.uid();
  v_regra  jsonb;
  v_curso  uuid;
  v_ordem  int;
  v_old    public.aula_assistida%rowtype;
  v_novo   jsonb := '[]'::jsonb;
  v_unido  jsonb;
  v_vistos numeric;
  v_add    numeric;
  v_teto   numeric;
  v_pct    numeric;
  v_fim    boolean;
  v_sit    text;
  v_total  int;
  v_conc   int;
  e        jsonb;
  a        numeric;
  b        numeric;
begin
  if v_user is null then raise exception 'sem sessão'; end if;
  if p_duracao is null or p_duracao < 1 or p_duracao > 6 * 3600 then raise exception 'duração inválida'; end if;
  if jsonb_typeof(p_trechos) <> 'array' or jsonb_array_length(p_trechos) > 300 then raise exception 'trechos inválidos'; end if;

  select valor into v_regra from public.regra_negocio where chave = 'curso.assistir_corretamente' and ativo;
  if v_regra is null then raise exception 'regra curso.assistir_corretamente ausente'; end if;

  select al.curso_id into v_curso from public.aulas_admin al where al.id = p_aula;
  if v_curso is null then raise exception 'aula inexistente'; end if;
  if not public.aula_pode_assistir(p_aula, v_user) then raise exception 'sem acesso à aula'; end if;
  -- N da aula = posição dela no curso (1..), pela mesma ordem da tela.
  select n into v_ordem from (
    select id, row_number() over (order by ordem, criado_em, id) n from public.aulas_admin where curso_id = v_curso
  ) x where x.id = p_aula;

  -- Trechos novos, recortados à duração.
  for e in select * from jsonb_array_elements(p_trechos) loop
    continue when jsonb_typeof(e) <> 'array' or jsonb_typeof(e->0) <> 'number' or jsonb_typeof(e->1) <> 'number';
    a := greatest(0, (e->>0)::numeric);
    b := least(p_duracao, (e->>1)::numeric);
    if b > a then v_novo := v_novo || jsonb_build_array(jsonb_build_array(a, b)); end if;
  end loop;

  select * into v_old from public.aula_assistida where user_id = v_user and aula_id = p_aula for update;

  v_unido  := public.trechos_unir(coalesce(v_old.trechos, '[]'::jsonb) || v_novo);
  v_vistos := coalesce((select sum((x->>1)::numeric - (x->>0)::numeric) from jsonb_array_elements(v_unido) x), 0);
  v_add    := v_vistos - coalesce(v_old.segundos_vistos, 0);

  -- Freio contra lote inventado: não dá para ter assistido mais do que o tempo que passou (até 2,5x de
  -- velocidade, +30 s de folga). Lote acima disso é DESCARTADO, e a resposta diz por quê.
  v_teto := 30 + 2.5 * coalesce(extract(epoch from now() - v_old.ultima_atividade), 0);
  if v_add > v_teto then
    return jsonb_build_object('ok', false, 'motivo', 'lote acima do tempo decorrido', 'pct', coalesce(v_old.pct, 0),
                              'situacao', coalesce(v_old.situacao, 'comecou'));
  end if;

  v_pct := least(100, round(v_vistos / p_duracao * 100, 1));
  v_fim := coalesce(v_old.chegou_fim, false) or coalesce(p_chegou_fim, false);
  v_sit := case
    when v_old.situacao = 'concluiu' or v_pct >= (v_regra->>'concluir_pct')::numeric then 'concluiu'
    when v_fim and v_pct < (v_regra->>'pulou_max_pct')::numeric then 'pulou'
    when v_pct >= (v_regra->>'metade_pct')::numeric then 'metade'
    else 'comecou' end;

  insert into public.aula_assistida as t (user_id, aula_id, curso_id, trechos, duracao_seg, segundos_vistos, pct,
                                         chegou_fim, situacao, concluida_em, ultima_atividade)
  values (v_user, p_aula, v_curso, v_unido, p_duracao, v_vistos, v_pct, v_fim, v_sit,
          case when v_sit = 'concluiu' then now() end, now())
  on conflict (user_id, aula_id) do update set
    trechos = excluded.trechos, duracao_seg = excluded.duracao_seg, segundos_vistos = excluded.segundos_vistos,
    pct = excluded.pct, chegou_fim = excluded.chegou_fim, situacao = excluded.situacao,
    concluida_em = coalesce(t.concluida_em, excluded.concluida_em), ultima_atividade = now();

  -- Mudanças de situação viram evento (uma vez cada).
  if v_old.user_id is null then
    insert into public.curso_aluno_evento (user_id, curso_id, aula_id, aula_ordem, evento)
    values (v_user, v_curso, p_aula, v_ordem, 'aula_iniciou');
  end if;
  if v_sit = 'concluiu' and v_old.situacao is distinct from 'concluiu' then
    insert into public.curso_aluno_evento (user_id, curso_id, aula_id, aula_ordem, evento)
    values (v_user, v_curso, p_aula, v_ordem, 'aula_concluiu');
    -- A conclusão da aula passa a depender dos 90%: é o mesmo registro que a tela e o pop-up já leem.
    insert into public.aula_progresso (user_id, aula_id, curso_id, concluida)
    values (v_user, p_aula::text, v_curso::text, true)
    on conflict (user_id, aula_id) do update set concluida = true;
  elsif v_sit = 'pulou' and v_old.situacao is distinct from 'pulou' then
    insert into public.curso_aluno_evento (user_id, curso_id, aula_id, aula_ordem, evento)
    values (v_user, v_curso, p_aula, v_ordem, 'aula_pulou');
  end if;

  -- Situação do aluno no curso: atividade agora, sai de "parado", e conclusão do curso.
  insert into public.curso_aluno (user_id, curso_id, ultima_atividade) values (v_user, v_curso, now())
  on conflict (user_id, curso_id) do update set ultima_atividade = now(), atualizado_em = now();

  if exists (select 1 from public.curso_aluno where user_id = v_user and curso_id = v_curso and parado_desde is not null) then
    update public.curso_aluno set parado_desde = null where user_id = v_user and curso_id = v_curso;
    insert into public.curso_aluno_evento (user_id, curso_id, evento) values (v_user, v_curso, 'voltou');
  end if;

  select count(*) into v_total from public.aulas_admin where curso_id = v_curso;
  select count(*) into v_conc from public.aula_assistida where user_id = v_user and curso_id = v_curso and situacao = 'concluiu';
  if v_total > 0 and v_conc >= v_total
     and exists (select 1 from public.curso_aluno where user_id = v_user and curso_id = v_curso and concluido_em is null) then
    update public.curso_aluno set concluido_em = now() where user_id = v_user and curso_id = v_curso;
    insert into public.curso_aluno_evento (user_id, curso_id, evento) values (v_user, v_curso, 'curso_concluiu');
  end if;

  return jsonb_build_object('ok', true, 'pct', v_pct, 'situacao', v_sit, 'concluida', v_sit = 'concluiu');
end $$;

-- ── 5. Parados (1x/dia, chamado pelo retencao-avisos-cron) ─────────────────────────────────────────
-- Aluno = quem abriu o curso (curso_acesso) ou comprou (compras_produtos ativa). Equipe fica fora.
-- `desde` = quando abriu/comprou: vale como "última atividade" de quem nunca deu play.
create or replace function public.curso_alunos_base(p_cursos uuid[])
returns table (user_id uuid, curso_id uuid, desde timestamptz)
language sql stable set search_path = public as $$
  select a.user_id, a.curso_id, max(a.desde)
    from (
      select ca.user_id, ca.curso_id, ca.iniciado_em as desde from public.curso_acesso ca where ca.curso_id = any (p_cursos)
      union all
      select cp.user_id, cp.produto_id, coalesce(cp.pago_em, cp.criado_em) from public.compras_produtos cp
       where cp.produto_tipo = 'curso' and cp.status = 'ativo' and cp.produto_id = any (p_cursos)
    ) a join public.perfis p on p.id = a.user_id
   where p.role not in ('admin', 'analista', 'consultor', 'advogado')
   group by 1, 2
$$;

-- Aluno = quem abriu o curso (curso_acesso) ou comprou (compras_produtos ativa). Equipe fica fora.
-- Última atividade = último trecho assistido; sem nenhum, a data em que abriu/comprou.
create or replace function public.curso_marcar_parados()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_regra jsonb;
  v_horas numeric;
  v_cursos uuid[];
  v_marcados int := 0;
begin
  if coalesce(auth.role(), '') <> 'service_role' and not public.eh_equipe() then
    raise exception 'só o servidor ou a equipe';
  end if;
  select valor into v_regra from public.regra_negocio where chave = 'curso.assistir_corretamente' and ativo;
  if v_regra is null then raise exception 'regra curso.assistir_corretamente ausente'; end if;
  v_horas  := (v_regra->>'parado_horas')::numeric;
  v_cursos := array(select jsonb_array_elements_text(v_regra->'cursos_acompanhados')::uuid);

  -- (a) garante a linha de cada aluno; (b) marca quem passou do prazo. Dois comandos de propósito:
  -- inserir e atualizar a MESMA linha num comando só dá conflito.
  insert into public.curso_aluno (user_id, curso_id)
  select b.user_id, b.curso_id from public.curso_alunos_base(v_cursos) b on conflict do nothing;

  with upd as (
    update public.curso_aluno c set parado_desde = now(), atualizado_em = now()
      from public.curso_alunos_base(v_cursos) b
     where c.user_id = b.user_id and c.curso_id = b.curso_id
       and c.concluido_em is null and c.parado_desde is null
       and greatest(coalesce(c.ultima_atividade, '-infinity'), coalesce(b.desde, '-infinity'))
           < now() - make_interval(secs => v_horas * 3600)
    returning c.user_id, c.curso_id
  ),
  ev as (
    insert into public.curso_aluno_evento (user_id, curso_id, evento)
    select u.user_id, u.curso_id, 'parado' from upd u
    returning 1
  )
  select count(*) into v_marcados from ev;

  return jsonb_build_object('ok', true, 'marcados_parados', v_marcados, 'cursos', to_jsonb(v_cursos));
end $$;

-- ── 6. Painel da turma (equipe) ────────────────────────────────────────────────────────────────────
create or replace function public.admin_turma_curso(p_curso uuid)
returns table (
  user_id uuid, nome text, email text, telefone text, origem text,
  aula_atual int, aula_atual_titulo text, aulas_concluidas int, total_aulas int,
  pct_curso numeric, situacao text, ultima_atividade timestamptz, parado_desde timestamptz, aulas jsonb)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not public.eh_equipe() then raise exception 'só a equipe'; end if;
  return query
  with aulas as (
    select al.id, al.titulo, row_number() over (order by al.ordem, al.criado_em, al.id)::int n
      from public.aulas_admin al where al.curso_id = p_curso
  ),
  alunos as (
    select ca.user_id, 'abriu'::text origem from public.curso_acesso ca where ca.curso_id = p_curso
    union
    select cp.user_id, 'comprou' from public.compras_produtos cp
     where cp.produto_tipo = 'curso' and cp.status = 'ativo' and cp.produto_id = p_curso
    union
    select aa.user_id, 'abriu' from public.aula_assistida aa where aa.curso_id = p_curso
  ),
  al2 as (
    select a.user_id, case when bool_or(a.origem = 'comprou') then 'comprou' else 'plano' end origem
      from alunos a group by 1
  ),
  det as (
    select a.user_id, au.n, au.titulo, aa.pct, aa.situacao, aa.ultima_atividade
      from al2 a cross join aulas au
      left join public.aula_assistida aa on aa.user_id = a.user_id and aa.aula_id = au.id
  ),
  agg as (
    select d.user_id,
           count(*) filter (where d.situacao = 'concluiu')::int conc,
           count(*)::int tot,
           round(avg(coalesce(d.pct, 0)), 1) pct,
           min(d.n) filter (where d.situacao is distinct from 'concluiu') atual,
           max(d.ultima_atividade) ult,
           bool_or(d.situacao is not null) comecou,
           jsonb_agg(jsonb_build_object('n', d.n, 'titulo', d.titulo, 'pct', coalesce(d.pct, 0),
                     'situacao', coalesce(d.situacao, 'nao_comecou')) order by d.n) aulas
      from det d group by 1
  )
  select g.user_id, p.nome, u.email::text, p.telefone, a.origem,
         coalesce(g.atual, g.tot), (select d.titulo from det d where d.user_id = g.user_id and d.n = coalesce(g.atual, g.tot)),
         g.conc, g.tot, g.pct,
         case
           when g.tot > 0 and g.conc >= g.tot then 'concluiu'
           when c.parado_desde is not null then 'parado'
           when not g.comecou then 'nao_comecou'
           else coalesce((select d.situacao from det d where d.user_id = g.user_id and d.n = g.atual), 'comecou')
         end,
         g.ult, c.parado_desde, g.aulas
    from agg g
    join al2 a on a.user_id = g.user_id
    left join public.perfis p on p.id = g.user_id
    left join auth.users u on u.id = g.user_id
    left join public.curso_aluno c on c.user_id = g.user_id and c.curso_id = p_curso
   where coalesce(p.role, '') not in ('admin', 'analista', 'consultor', 'advogado')
   order by g.ult desc nulls last;
end $$;
