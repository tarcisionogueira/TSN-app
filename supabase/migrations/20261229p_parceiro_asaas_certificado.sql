-- PARCERIA SÓ VALE COM ASAAS + CERTIFICADO DIGITAL (29/12, dono): "o termo só ser efetivo com a conta do Asaas com o
-- certificado digital dentro", para a nota da parte do parceiro sair da empresa dele. O servidor confere lendo a conta
-- com uma chave informada pelo parceiro (api/_parceiro-fiscal.js) e guarda SÓ o resultado, nunca a chave.
-- A regra nasce DESLIGADA: nada muda no repasse até o dono ligar.
create table if not exists public.parceiro_asaas_fiscal (
  user_id uuid primary key references public.perfis(id) on delete cascade,
  cnpj_conta text,
  faltando jsonb not null default '[]'::jsonb,
  ok boolean not null default false,
  certificado_ate date,
  conferido_em timestamptz not null default now()
);
alter table public.parceiro_asaas_fiscal enable row level security;
comment on table public.parceiro_asaas_fiscal is 'Conferência da conta Asaas do parceiro (certificado digital e dados fiscais). Só o servidor lê e grava.';

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo) values (
  'comissao.split_exige_certificado', '{"revalidar_dias": 180}'::jsonb,
  'Dono, 29/12: parceiro só recebe por split com conta Asaas conferida (certificado digital, inscrição municipal, CNPJ validado). Sem isso a comissão fica no saldo. Quem está em comissao.split_sem_requisitos segue dispensado até sair da lista.',
  array['parceiro_split_apto', 'parceiro_fiscal_ok'], false)
on conflict (chave) do nothing;

create or replace function public.parceiro_fiscal_ok(p_user uuid) returns boolean
language sql stable set search_path to 'public' as $$
  -- Regra de negócio aplicada aqui: comissao.split_exige_certificado
  select coalesce((
    select f.ok and f.certificado_ate >= current_date
           and f.conferido_em > now() - make_interval(days => coalesce((select (valor->>'revalidar_dias')::int from regra_negocio where chave = 'comissao.split_exige_certificado'), 180))
           -- empresa trocada depois da conferência: vale de novo só quando a conta for reconferida
           and f.cnpj_conta = regexp_replace(coalesce((select cnpj from perfis where id = p_user), ''), '\D', '', 'g')
      from parceiro_asaas_fiscal f where f.user_id = p_user), false);
$$;

do $mig$
declare d text;
begin
  d := pg_get_functiondef('public.parceiro_split_apto(uuid)'::regprocedure);
  if position('split_exige_certificado' in d) = 0 then
    if position('  return jsonb_build_object(''apto'', cardinality(v_f) = 0' in d) = 0 then raise exception 'parceiro_split_apto mudou de forma'; end if;
    d := replace(d, '  return jsonb_build_object(''apto'', cardinality(v_f) = 0',
      E'  -- comissao.split_exige_certificado (29/12)\n'
      || E'  if exists (select 1 from regra_negocio where chave = ''comissao.split_exige_certificado'' and ativo) and not parceiro_fiscal_ok(p_user) then\n'
      || E'    v_f := array_append(v_f, ''conta Asaas com certificado digital conferida'');\n  end if;\n'
      || '  return jsonb_build_object(''apto'', cardinality(v_f) = 0');
    execute d;
  end if;
end $mig$;

-- Cadastrar a carteira vem ANTES da conferência: esta falta não pode impedir o cadastro.
create or replace function public.parceiro_carteira_elegivel(p_user uuid) returns jsonb
language sql stable set search_path to 'public' as $$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto (mesmas exigências do saque, via parceiro_split_apto)
  select jsonb_build_object(
    'elegivel', jsonb_array_length(f) = 0,
    'ja_tem', exists (select 1 from parceiro_split s where s.user_id = p_user),
    'faltando', f,
    'motivo', case when f ? 'papel_sem_comissao' then 'papel_sem_comissao'
                   when jsonb_array_length(f) > 0 then 'requisitos_do_saque' end)
    from (select coalesce(parceiro_split_apto(p_user)->'faltando', '["cadastro ilegível"]'::jsonb) - 'conta Asaas com certificado digital conferida' f) x;
$$;

create or replace function public.asaas_split_info() returns jsonb
language sql stable security definer set search_path to 'public' as $$
  select jsonb_build_object(
    'split_ativo', exists (select 1 from parceiro_split s where s.user_id = auth.uid() and s.ativo),
    'tem_carteira', exists (select 1 from parceiro_split s where s.user_id = auth.uid()),
    'em_conferencia', exists (select 1 from parceiro_split s where s.user_id = auth.uid() and not s.ativo and s.validado_por is null),
    'origem', (select s.origem from parceiro_split s where s.user_id = auth.uid()),
    'elegivel', coalesce((el->>'elegivel')::boolean, false),
    'faltando', el->'faltando',
    'cnpj', (select p.cnpj from perfis p where p.id = auth.uid() and p.pj_validada_em is not null),
    'link_afiliado', (select nullif(trim(value), '') from app_config where key = 'asaas_link_afiliado'),
    -- Checklist: o que vale para TODOS, inclusive para quem hoje está dispensado (ele precisa saber o que falta).
    'exige_certificado', coalesce((select ativo from regra_negocio where chave = 'comissao.split_exige_certificado'), false),
    'passos', (select jsonb_build_object(
        'termo', p.parceiro_aceite_em is not null and coalesce(p.termos_uso_versao, '') = coalesce(regra('saque.exige_termos_vigentes')->>'versao', ''),
        'identidade', coalesce(p.identidade_validada, false),
        'empresa', p.pj_validada_em is not null and coalesce(btrim(p.cnpj), '') <> '' and not coalesce(p.pj_revalidacao_pendente, false),
        'carteira', exists (select 1 from parceiro_split s where s.user_id = p.id and s.ativo),
        'fiscal', parceiro_fiscal_ok(p.id)) from perfis p where p.id = auth.uid()),
    'fiscal', (select jsonb_build_object('faltando', f.faltando, 'certificado_ate', f.certificado_ate, 'conferido_em', f.conferido_em) from parceiro_asaas_fiscal f where f.user_id = auth.uid()))
  from (select parceiro_carteira_elegivel(auth.uid()) el) x;
$$;
