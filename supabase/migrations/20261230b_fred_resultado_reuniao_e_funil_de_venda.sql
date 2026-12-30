-- Ações 4 e 5 da arena do Fred (30/12, dono: "siga com as próximas ações da arena").
-- (5) Eram 12 reservas e nenhuma presença gravada: não dava para saber se a Assessoria falha por preço, perfil ou falta.
alter table public.agenda_avaliacao add column if not exists resultado text;
alter table public.agenda_avaliacao add column if not exists resultado_em timestamptz;
alter table public.agenda_avaliacao add column if not exists resultado_aviso_em timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'agenda_avaliacao_resultado_check') then
    alter table public.agenda_avaliacao add constraint agenda_avaliacao_resultado_check
      check (resultado is null or resultado in ('compareceu', 'faltou', 'remarcar', 'fechou'));
  end if;
end $$;
-- Falta marcada antes desta coluna existir.
update public.agenda_avaliacao set resultado = 'faltou', resultado_em = falta_em where falta_em is not null and resultado is null;

create or replace function public.agenda_zerar_confirmacao()
 returns trigger language plpgsql set search_path to 'public'
as $function$
begin
  if new.reservado_em is distinct from old.reservado_em then
    new.confirmar_status := null; new.confirmar_enviado_em := null; new.presenca_em := null; new.sem_resposta_aviso_em := null; new.falta_em := null;
    new.confirmar_prazo_em := null; new.resultado := null; new.resultado_em := null; new.resultado_aviso_em := null;
  end if;
  return new;
end $function$;

-- (4) Link de venda com código da conversa. O código é aleatório: telefone nunca vai na URL.
create table if not exists public.wa_links_venda (
  codigo text primary key check (codigo ~ '^[0-9a-f]{10}$'),
  telefone text not null unique,
  criado_em timestamptz not null default now(),
  enviado_em timestamptz,
  aberto_em timestamptz,
  checkout_em timestamptz
);
alter table public.wa_links_venda enable row level security;
comment on table public.wa_links_venda is 'Código por conversa no utm_term (wa-<codigo>) dos links do Fred. Só o servidor lê e grava (RLS sem política).';
comment on column public.wa_links_venda.checkout_em is 'Abriu o checkout de PLANO (evento checkout_aberto). O curso é pago na própria página e não passa por ele.';

-- Uma linha por origem. Leitura: select * from public.wa_funil_venda(7);
create or replace function public.wa_funil_venda(p_dias integer default 7)
 returns table(origem text, pessoas bigint, continuaram bigint, disseram_reserva bigint, marcaram_reuniao bigint, compareceram bigint,
               receberam_link bigint, abriram_link bigint, pagaram bigint)
 language sql stable set search_path to 'public'
as $function$
  with primeiras as (
    select telefone, min(criado_em) t1, count(*) n, (array_agg(texto order by criado_em))[1] texto1
      from wa_mensagens where direcao = 'recebida' group by telefone
  ), c as (
    select p.telefone, p.t1, p.n, w.user_id, w.dossie, agenda_chave_telefone(p.telefone) chave,
      case when w.origem->>'headline' ~* 'assessoria' or p.texto1 ~* 'assessoria para arrematar' then 'Anúncio da Assessoria'
           when w.origem->>'headline' ~* 'pronto para arrematar' then 'Anúncio da palestra'
           when w.origem is not null then 'Outro anúncio'
           when p.texto1 ~* 'instagram' then 'Instagram'
           else 'Direto e outros' end origem
      from primeiras p join wa_conversas w on w.telefone = p.telefone
     where p.t1 > now() - make_interval(days => p_dias)
  ), contas as (
    select c.telefone, c.user_id uid from c where c.user_id is not null
    union
    select c.telefone, f.id from c join perfis f on f.telefone is not null and agenda_chave_telefone(f.telefone) = c.chave
  ), reunioes as (
    select agenda_chave_telefone(telefone) chave, reservado_em, resultado from agenda_avaliacao where reservado_em is not null and telefone is not null
    union all
    select agenda_chave_telefone(telefone), reservado_em, null from agenda_avaliacao_historico where telefone is not null
  )
  select c.origem, count(*), count(*) filter (where c.n >= 2),
    count(*) filter (where nullif(c.dossie->>'capital_valor', '') is not null
      or exists (select 1 from contas k join perfis f on f.id = k.uid where k.telefone = c.telefone and f.capital_disponivel > 0)),
    count(*) filter (where exists (select 1 from reunioes r where r.chave = c.chave and r.reservado_em >= c.t1)),
    count(*) filter (where exists (select 1 from reunioes r where r.chave = c.chave and r.reservado_em >= c.t1 and r.resultado in ('compareceu', 'fechou'))),
    count(*) filter (where exists (select 1 from wa_mensagens m where m.telefone = c.telefone and m.direcao = 'enviada'
      and m.texto ~ 'utm_medium=ia' and m.texto ~ '(/p/(curso|ebook)/|#/planos)')),
    count(*) filter (where exists (select 1 from wa_links_venda l where l.telefone = c.telefone and l.aberto_em is not null)),
    count(*) filter (where exists (
        select 1 from compras_produtos x where x.valor > 0 and x.status = 'ativo' and not coalesce(x.via_bonus, false) and coalesce(x.pago_em, x.criado_em) >= c.t1
          and (x.user_id in (select k.uid from contas k where k.telefone = c.telefone)
            or x.atribuicao->>'utm_term' = (select 'wa-' || l.codigo from wa_links_venda l where l.telefone = c.telefone)))
      or exists (select 1 from mp_pagamentos g where g.status = 'approved' and g.valor > 0 and g.criado_em >= c.t1
          and g.user_id in (select k.uid from contas k where k.telefone = c.telefone)))
  from c group by c.origem order by 2 desc;
$function$;
comment on function public.wa_funil_venda(integer) is 'Funil do Fred por origem, das pessoas que escreveram pela 1ª vez no período. abriram_link só existe desde 30/12/2026; pagaram cobre compras de produto e Mercado Pago ligadas à conta, não Pix direto.';
