-- CARTEIRA ASAAS PELO PRÓPRIO PARCEIRO (11/12, dono): "quem clicar no link de afiliado do Asaas
-- já tem seu Wallet ID cadastrado ... o campo certinho para preencher para receber o split".
--
-- Dois caminhos, os dois pela tela do parceiro (api/asaas.js, ação `parceiro_carteira`):
--   · "Já tenho conta Asaas": informa o walletId.
--   · "Criar minha conta Asaas": o servidor cria a subconta (POST /v3/accounts) e grava o walletId
--     que o Asaas devolve — o parceiro não digita nada.
-- Salvaguarda: o PRIMEIRO cadastro é do parceiro; TROCAR a carteira continua só pela equipe
-- (Admin → Financeiro → Carteiras Asaas). Uma conta invadida não consegue redirecionar repasses.
-- Todo cadastro gera auditoria, e-mail ao parceiro e aviso à equipe.

alter table public.parceiro_split add column if not exists origem text not null default 'equipe';
alter table public.parceiro_split add column if not exists asaas_account_id text;

-- Pode cadastrar? Mesmo critério de quem ganha comissão: papel elegível e termo de parceiro aceito.
create or replace function public.parceiro_carteira_elegivel(p_user uuid)
returns jsonb
language sql stable set search_path to 'public'
as $$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto
  select jsonb_build_object(
    'elegivel', coalesce(pode_ganhar_comissao(p.role) and p.parceiro_aceite_em is not null, false),
    'ja_tem', exists (select 1 from parceiro_split s where s.user_id = p.id),
    'motivo', case when not pode_ganhar_comissao(p.role) then 'papel_sem_comissao'
                   when p.parceiro_aceite_em is null then 'sem_aceite_parceiro' end)
    from perfis p where p.id = p_user;
$$;

-- Grava o primeiro cadastro. SECURITY INVOKER: só tem efeito com a service key (RLS de
-- parceiro_split sem política), ou seja, só pela API.
create or replace function public.parceiro_carteira_registrar(p_user uuid, p_wallet text, p_origem text, p_account text default null)
returns jsonb
language plpgsql set search_path to 'public'
as $$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto
declare v_w text := lower(trim(coalesce(p_wallet, ''))); v_el jsonb;
begin
  if p_origem not in ('autocadastro', 'subconta') then return jsonb_build_object('ok', false, 'erro', 'origem_invalida'); end if;
  if v_w !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok', false, 'erro', 'carteira_invalida');
  end if;
  v_el := parceiro_carteira_elegivel(p_user);
  if v_el is null or not (v_el->>'elegivel')::boolean then return jsonb_build_object('ok', false, 'erro', coalesce(v_el->>'motivo', 'nao_elegivel')); end if;
  if exists (select 1 from parceiro_split where wallet_id = v_w and user_id <> p_user) then
    return jsonb_build_object('ok', false, 'erro', 'carteira_de_outro_parceiro');
  end if;
  insert into parceiro_split (user_id, wallet_id, ativo, observacao, origem, asaas_account_id, atualizado_em)
  values (p_user, v_w, true, case when p_origem = 'subconta' then 'Conta Asaas criada pelo app' else 'Informada pelo parceiro' end,
          p_origem, nullif(p_account, ''), now())
  on conflict (user_id) do nothing;
  if not found then return jsonb_build_object('ok', false, 'erro', 'ja_cadastrada'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- O aviso da tela passa a dizer também se o parceiro pode cadastrar e por onde veio a carteira.
create or replace function public.asaas_split_info()
returns jsonb
language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object(
    'split_ativo', exists (select 1 from parceiro_split s where s.user_id = auth.uid() and s.ativo),
    'tem_carteira', exists (select 1 from parceiro_split s where s.user_id = auth.uid()),
    'origem', (select s.origem from parceiro_split s where s.user_id = auth.uid()),
    'elegivel', coalesce((parceiro_carteira_elegivel(auth.uid())->>'elegivel')::boolean, false),
    'link_afiliado', (select nullif(trim(value), '') from app_config where key = 'asaas_link_afiliado'));
$$;

update public.regra_negocio
   set aplicada_por = (select array_agg(distinct x) from unnest(coalesce(aplicada_por, '{}') || array['parceiro_carteira_elegivel','parceiro_carteira_registrar']) x),
       atualizado_em = now()
 where chave = 'comissao.split_asaas_direto';
