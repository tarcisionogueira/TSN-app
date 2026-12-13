-- CLIENTE DO PRODUTO É DO COPRODUTOR (13/12, dono): "a coparticipação é desse produto. E os clientes que vierem
-- através desse produto, ele ganha também." Quem compra o PPA7D passa a ter o coprodutor como upline, para que as
-- compras SEGUINTES (a assinatura quando os 3 meses de TOP2 do curso vencerem, outros produtos) comissionem ele.
--
-- Mesmo desenho do lançador da Homio (comercial.lancador_homio / homio_vincular_lancador):
--   · só vincula quem NÃO tem parceiro de verdade (indicado_por nulo ou carimbo 'padrao_dono'): parceiro que trouxe
--     o cliente continua sendo o dono da indicação;
--   · não forma ciclo, não vincula o próprio coprodutor nem as contas da lista `excluir`.
-- A venda do próprio PPA7D NÃO muda: confirmar_compra_produto usa o ref_codigo gravado na compra, não indicado_por
-- (e a venda vinda do Google Shopping segue sem parceiro, regra comissao.canal_proprio). Ele recebe por ela só a
-- coprodução, como já era.

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values (
  'comissao.cliente_do_produto',
  jsonb_build_object(
    'produtos', jsonb_build_array(jsonb_build_object(
      'produto_id', '76a935f1-6a1c-4d87-bc20-33b1699db330',
      'produto', 'PPA7D — Pronto para Arrematar em 7 Dias',
      'upline', '60aaf3fc-a4a1-4e42-9b73-10ae79833f18')),
    'sobrescreve_so', 'padrao_dono',
    'excluir', (select valor->'excluir' from public.regra_negocio where chave = 'comercial.lancador_homio')),
  'Quem compra o produto passa a ter o coprodutor como upline (indicado_por), se ainda não tiver parceiro de verdade. Vale para as compras seguintes do cliente; a venda do próprio produto segue a atribuição da compra.',
  array['produto_vincular_cliente'],
  true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

create or replace function public.produto_vincular_cliente(p_compra_id uuid)
returns boolean
language plpgsql
set search_path to 'public'
as $$
  -- Regra de negócio aplicada aqui: comissao.cliente_do_produto
  -- Sem SECURITY DEFINER de propósito: chamada pela API, roda com o papel de quem chama e a RLS de perfis barra.
  -- Pelo gatilho (definer), roda com os direitos do dono da função.
declare
  v_regra jsonb; v_user uuid; v_prod uuid; v_up uuid;
begin
  select user_id, produto_id into v_user, v_prod from compras_produtos where id = p_compra_id and status = 'ativo';
  if v_user is null then return false; end if;
  select valor into v_regra from regra_negocio where chave = 'comissao.cliente_do_produto' and ativo;
  if v_regra is null then return false; end if;
  select nullif(e->>'upline', '')::uuid into v_up
    from jsonb_array_elements(coalesce(v_regra->'produtos', '[]'::jsonb)) e
   where e->>'produto_id' = v_prod::text limit 1;
  if v_up is null or v_up = v_user then return false; end if;
  if coalesce(v_regra->'excluir', '[]'::jsonb) ? v_user::text then return false; end if;
  if not exists (select 1 from perfis where id = v_up and ativo) then return false; end if;
  if formaria_ciclo_indicacao(v_user, v_up) then return false; end if;

  update perfis
     set indicado_por = v_up, indicacao_origem = 'cliente_do_produto'
   where id = v_user
     and (indicado_por is null or indicacao_origem = 'padrao_dono')
     and indicado_por is distinct from v_up;
  return found;
end;
$$;

create or replace function public.trg_produto_vincular_cliente()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if new.status = 'ativo' and (tg_op = 'INSERT' or old.status is distinct from 'ativo') then
    perform produto_vincular_cliente(new.id);
  end if;
  return new;
end;
$$;

-- Função de gatilho (returns trigger) não pode ser chamada pela API: o definer não fica exposto.

create or replace trigger compras_produtos_vincular_cliente
  after insert or update of status on public.compras_produtos
  for each row execute function public.trg_produto_vincular_cliente();

-- Quem já comprou o PPA7D antes desta regra entra pela mesma função (ela mesma filtra quem já tem parceiro).
select public.produto_vincular_cliente(id) from public.compras_produtos
 where produto_id = '76a935f1-6a1c-4d87-bc20-33b1699db330' and status = 'ativo';
