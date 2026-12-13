-- O PARCEIRO TROCA A PRÓPRIA CONTA ASAAS DO SPLIT (13/12, dono): "ele tem que ter permissão de trocar a conta, se for
-- pessoa física para jurídica do Asaas, tem que ter essa flexibilidade para receber o split de pagamento numa conta
-- nova". Até aqui só o PRIMEIRO cadastro era pelo parceiro; trocar era pelo suporte.
--
-- parceiro_carteira_trocar: mesmas checagens do cadastro (formato, elegibilidade, carteira de outro parceiro), mais
-- "é a mesma carteira". A carteira anterior vai para parceiro_split_historico (nunca se perde de onde saiu um split
-- antigo). Conta criada pelo app (subconta, no CNPJ validado) vale na hora; Wallet ID informado volta para a
-- conferência da equipe antes de receber — é a trava contra quem invadir a conta e trocar a carteira para desviar.
-- Chamada só pelo servidor (api/asaas.js, ação parceiro_carteira com trocar=true), com a chave de serviço.

create table if not exists public.parceiro_split_historico (
  id bigserial primary key,
  user_id uuid not null references public.perfis(id),
  wallet_id text not null,
  origem text,
  asaas_account_id text,
  estava_ativa boolean,
  validado_por uuid,
  cadastrada_em timestamptz,
  substituida_em timestamptz not null default now(),
  substituida_por_origem text
);
alter table public.parceiro_split_historico enable row level security;
create index if not exists parceiro_split_historico_user on public.parceiro_split_historico (user_id, substituida_em desc);
comment on table public.parceiro_split_historico is
  'Carteiras Asaas de split substituídas pelo parceiro (parceiro_carteira_trocar). Só o servidor lê/grava (RLS sem política).';

create or replace function public.parceiro_carteira_trocar(p_user uuid, p_wallet text, p_origem text, p_account text default null)
returns jsonb
language plpgsql
set search_path to 'public'
as $function$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto
  -- invoker de propósito: só o servidor (chave de serviço) alcança parceiro_split e o histórico; pela API a RLS barra.
declare v_w text := lower(trim(coalesce(p_wallet, ''))); v_el jsonb; v_ativa boolean := p_origem = 'subconta'; v_atual record;
begin
  if p_origem not in ('autocadastro', 'subconta') then return jsonb_build_object('ok', false, 'erro', 'origem_invalida'); end if;
  if v_w !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok', false, 'erro', 'carteira_invalida');
  end if;
  v_el := parceiro_carteira_elegivel(p_user);
  if v_el is null or not (v_el->>'elegivel')::boolean then
    return jsonb_build_object('ok', false, 'erro', coalesce(v_el->>'motivo', 'nao_elegivel'), 'faltando', v_el->'faltando');
  end if;
  select * into v_atual from parceiro_split where user_id = p_user for update;
  if not found then return jsonb_build_object('ok', false, 'erro', 'sem_carteira'); end if;
  if lower(v_atual.wallet_id) = v_w then return jsonb_build_object('ok', false, 'erro', 'mesma_carteira'); end if;
  if exists (select 1 from parceiro_split where lower(wallet_id) = v_w and user_id <> p_user) then
    return jsonb_build_object('ok', false, 'erro', 'carteira_de_outro_parceiro');
  end if;

  insert into parceiro_split_historico (user_id, wallet_id, origem, asaas_account_id, estava_ativa, validado_por, cadastrada_em, substituida_por_origem)
  values (p_user, v_atual.wallet_id, v_atual.origem, v_atual.asaas_account_id, v_atual.ativo, v_atual.validado_por, v_atual.criado_em, p_origem);

  update parceiro_split
     set wallet_id = v_w, ativo = v_ativa, origem = p_origem, asaas_account_id = nullif(p_account, ''), validado_por = null,
         observacao = case when v_ativa then 'Trocada pelo parceiro: conta Asaas criada pelo app com o CNPJ validado'
                           else 'Trocada pelo parceiro: Wallet ID informado, conferir no Asaas antes de ativar' end,
         atualizado_em = now()
   where user_id = p_user;
  return jsonb_build_object('ok', true, 'ativa', v_ativa, 'trocada', true);
end $function$;
