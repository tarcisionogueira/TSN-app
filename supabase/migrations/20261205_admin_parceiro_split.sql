-- Tela do Admin para cadastrar a carteira Asaas do parceiro (split, 05/12). parceiro_split segue sem
-- política de RLS: o acesso é só por estas duas funções, que exigem admin (is_admin()).
alter table public.parceiro_split
  add column if not exists validado_por uuid references public.perfis(id),
  add column if not exists atualizado_em timestamptz not null default now();

create or replace function public.admin_parceiro_split_listar()
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public', 'auth'
as $function$
begin
  if not is_admin() then raise exception 'acesso restrito ao administrador'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'user_id', s.user_id, 'nome', p.nome, 'email', u.email, 'codigo', p.codigo_indicacao,
             'role', p.role, 'wallet_id', s.wallet_id, 'ativo', s.ativo, 'observacao', s.observacao,
             'atualizado_em', s.atualizado_em, 'validado_por', v.nome,
             'recebido_mes', saque_sacado_na_janela(s.user_id))
           order by s.ativo desc, p.nome)
      from parceiro_split s
      join perfis p on p.id = s.user_id
      left join auth.users u on u.id = s.user_id
      left join perfis v on v.id = s.validado_por), '[]'::jsonb);
end $function$;

-- p_parceiro: e-mail OU código de indicação do parceiro. Carteira Asaas = UUID (walletId).
create or replace function public.admin_parceiro_split_salvar(p_parceiro text, p_wallet text, p_ativo boolean, p_observacao text default null)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_id uuid; v_nome text; v_w text := lower(trim(coalesce(p_wallet, '')));
begin
  if not is_admin() then raise exception 'acesso restrito ao administrador'; end if;
  select p.id, p.nome into v_id, v_nome from perfis p left join auth.users u on u.id = p.id
   where lower(u.email) = lower(trim(p_parceiro)) or upper(p.codigo_indicacao) = upper(trim(p_parceiro))
   limit 1;
  if v_id is null then return jsonb_build_object('ok', false, 'erro', 'parceiro_nao_encontrado'); end if;
  if v_w !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok', false, 'erro', 'carteira_invalida');
  end if;
  insert into parceiro_split (user_id, wallet_id, ativo, observacao, validado_por, atualizado_em)
  values (v_id, v_w, coalesce(p_ativo, true), nullif(trim(p_observacao), ''), auth.uid(), now())
  on conflict (user_id) do update set wallet_id = excluded.wallet_id, ativo = excluded.ativo,
    observacao = excluded.observacao, validado_por = excluded.validado_por, atualizado_em = now();
  return jsonb_build_object('ok', true, 'user_id', v_id, 'nome', v_nome);
end $function$;
