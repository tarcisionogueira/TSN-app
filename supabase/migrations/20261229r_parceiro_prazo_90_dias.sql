-- PRAZO PARA O PARCEIRO REGULARIZAR (29/12, dono): 90 dias a contar do aviso do 1º valor a receber. Sem conta Asaas com
-- certificado digital conferida, a parceria é encerrada e o cadastro volta a ser de usuário comum.
-- `perda_saldo` nasce FALSE: só liga depois da validação do jurídico, e só alcança quem aceitou o termo com a cláusula.
-- Comissão ganha antes de `protege_ate` nunca é cancelada por esta rotina.
create table if not exists public.parceiro_prazo (
  user_id uuid primary key references public.perfis(id) on delete cascade,
  inicio_em timestamptz,
  avisos int not null default 0,
  avisado_em timestamptz,
  encerrado_em timestamptz,
  valor_cancelado numeric
);
alter table public.parceiro_prazo enable row level security;
comment on table public.parceiro_prazo is 'Relógio de 90 dias do parceiro sem conta Asaas conferida. inicio_em nulo = regularizado. Só o servidor lê e grava.';

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo) values (
  'parceiro.prazo_regularizacao',
  '{"dias": 90, "avisos": [0, 30, 60, 83], "perda_saldo": false, "protege_ate": "2026-12-30T03:00:00Z", "termo_desde": "2026-12-29T22:30:00Z"}'::jsonb,
  'Dono, 29/12: parceiro com valor a receber tem 90 dias, contados do aviso, para ter a conta Asaas com certificado digital conferida. Sem isso a parceria é encerrada e ele volta ao cadastro comum. perda_saldo só liga com a validação do jurídico.',
  array['parceiro_prazo_pendentes', 'parceiro_prazo_encerrar'], true)
on conflict (chave) do nothing;

-- Abre o relógio de quem passou a dever a regularização, zera o de quem regularizou e devolve quem tem aviso a receber.
create or replace function public.parceiro_prazo_pendentes()
returns table(user_id uuid, nome text, saldo numeric, protegido numeric, nivel int, avisos int, restam int, prazo_ate date, encerrar boolean)
language plpgsql security invoker set search_path to 'public' as $$
#variable_conflict use_column
declare r jsonb := (select valor from regra_negocio where chave = 'parceiro.prazo_regularizacao' and ativo);
        v_dias int; v_teste text := coalesce((select value from app_config where key = 'contas_teste'), '');
begin
  if r is null then return; end if;
  v_dias := (r->>'dias')::int;

  insert into parceiro_prazo as z (user_id, inicio_em)
  select p.id, now() from perfis p
   where p.parceiro_aceite_em is not null and pode_ganhar_comissao(p.role) and not parceiro_fiscal_ok(p.id)
     and position(p.id::text in v_teste) = 0
     and (select coalesce(sum(s.valor), 0) from saldo_lancamentos s where s.user_id = p.id and s.status <> 'cancelado') > 0
  on conflict (user_id) do update set inicio_em = now(), avisos = 0, avisado_em = null, encerrado_em = null, valor_cancelado = null
   where z.inicio_em is null or z.encerrado_em is not null;

  update parceiro_prazo z set inicio_em = null, avisos = 0, avisado_em = null
   where z.inicio_em is not null and z.encerrado_em is null
     and (parceiro_fiscal_ok(z.user_id) or exists (select 1 from perfis p where p.id = z.user_id and p.parceiro_aceite_em is null));

  return query
  with x as (
    select z.*, p.nome as n, extract(epoch from now() - z.inicio_em) / 86400 as d,
           (select coalesce(sum(s.valor), 0) from saldo_lancamentos s where s.user_id = z.user_id and s.status <> 'cancelado') as total,
           (select coalesce(sum(s.valor), 0) from saldo_lancamentos s where s.user_id = z.user_id and s.status <> 'cancelado' and s.criado_em < (r->>'protege_ate')::timestamptz) as prot
      from parceiro_prazo z join perfis p on p.id = z.user_id
     where z.inicio_em is not null and z.encerrado_em is null),
  y as (select x.*, (select count(*)::int from jsonb_array_elements_text(r->'avisos') a where a::int <= x.d) as devido from x)
  select y.user_id, y.n, y.total, greatest(least(y.prot, y.total), 0), y.devido, y.avisos,
         greatest(ceil(v_dias - y.d), 0)::int, ((y.inicio_em + make_interval(days => v_dias)) at time zone 'America/Sao_Paulo')::date,
         -- só encerra com TODOS os avisos entregues e uma semana depois do último
         y.d >= v_dias and y.avisos >= jsonb_array_length(r->'avisos') and y.avisado_em < now() - interval '6 days'
    from y where y.devido > y.avisos or y.d >= v_dias;
end $$;

create or replace function public.parceiro_prazo_encerrar(p_user uuid) returns jsonb
language plpgsql security invoker set search_path to 'public' as $$
declare r jsonb := (select valor from regra_negocio where chave = 'parceiro.prazo_regularizacao' and ativo);
        z parceiro_prazo; v_perde boolean; v_disp numeric := 0; v_prot numeric := 0; v_canc numeric := 0; v_fut numeric := 0;
begin
  if r is null then return jsonb_build_object('ok', false, 'motivo', 'regra desligada'); end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  select * into z from parceiro_prazo where user_id = p_user for update;
  -- Confere tudo de novo aqui: quem regularizou entre a leitura e o encerramento não pode ser atingido.
  if z.inicio_em is null or z.encerrado_em is not null or parceiro_fiscal_ok(p_user)
     or z.inicio_em > now() - make_interval(days => (r->>'dias')::int) or z.avisos < jsonb_array_length(r->'avisos')
     or z.avisado_em is null or z.avisado_em > now() - interval '6 days' then
    return jsonb_build_object('ok', false, 'motivo', 'prazo não cumprido');
  end if;
  v_perde := coalesce((r->>'perda_saldo')::boolean, false)
    and exists (select 1 from perfis where id = p_user and parceiro_aceite_versao_em >= (r->>'termo_desde')::timestamptz);
  if v_perde then
    with c as (update saldo_lancamentos set status = 'cancelado' where user_id = p_user and status = 'a_liberar' and criado_em >= (r->>'protege_ate')::timestamptz returning valor)
    select coalesce(sum(valor), 0) into v_fut from c;
    select coalesce(sum(valor), 0), coalesce(sum(valor) filter (where criado_em < (r->>'protege_ate')::timestamptz), 0) into v_disp, v_prot
      from saldo_lancamentos where user_id = p_user and status not in ('cancelado', 'a_liberar');
    v_canc := round(greatest(v_disp - greatest(v_prot, 0), 0), 2);
    if v_canc > 0 then
      insert into saldo_lancamentos (user_id, tipo, valor, descricao, status)
      values (p_user, 'caducidade_abandono', -v_canc, 'Parceria encerrada: prazo de 90 dias sem regularização (termo de parceria, item 5)', 'sacado');
    end if;
  end if;
  update perfis set parceiro_aceite_em = null, parceiro_aceite_versao = null, parceiro_aceite_versao_em = null where id = p_user;
  update parceiro_prazo set encerrado_em = now(), valor_cancelado = v_canc + v_fut where user_id = p_user;
  return jsonb_build_object('ok', true, 'cancelado', v_canc + v_fut);
end $$;

-- As duas rodam com a permissão de QUEM CHAMA: a RLS sem política fecha a tabela, então só o servidor consegue usá-las.

-- O checklist mostra a data-limite.
do $mig$
declare d text := pg_get_functiondef('public.asaas_split_info()'::regprocedure); a text := '''passos'', (select jsonb_build_object(';
begin
  if position('prazo_ate' in d) = 0 then
    if position(a in d) = 0 then raise exception 'asaas_split_info mudou de forma'; end if;
    execute replace(d, a, '''prazo_ate'', (select ((z.inicio_em + make_interval(days => (select (valor->>''dias'')::int from regra_negocio where chave = ''parceiro.prazo_regularizacao''))) at time zone ''America/Sao_Paulo'')::date from parceiro_prazo z where z.user_id = auth.uid() and z.inicio_em is not null and z.encerrado_em is null),' || E'\n    ' || a);
  end if;
end $mig$;
