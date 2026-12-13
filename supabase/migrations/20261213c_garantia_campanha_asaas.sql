-- Garantia de campanha (13/12): o checkout do PPA7D vai primeiro ao ASAAS (boleto e cartão parcelado; o MP é a
-- reserva), então o reembolso precisa servir aos dois gateways. Só muda a lista de gateways aceitos e o retorno
-- passa a dizer qual é; o resto da regra é a de 20261213b.
create or replace function public.garantia_campanha_avaliar(p_compra uuid, p_quem uuid)
returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare c record; o record; efet jsonb;
begin
  -- Regra de negócio aplicada aqui: produto.garantia_campanha
  if not coalesce((select r.ativo from regra_negocio r where r.chave = 'produto.garantia_campanha'), false) then
    return jsonb_build_object('pode', false, 'motivo', 'regra_inativa'); end if;
  begin efet := (select value::jsonb from app_config where key = 'garantia_efetivadores');
  exception when others then efet := null; end;
  if efet is null or jsonb_typeof(efet) <> 'array' or not efet ? p_quem::text then
    return jsonb_build_object('pode', false, 'motivo', 'so_dono_ou_romualdo'); end if;
  select * into c from compras_produtos where id = p_compra;
  if not found then return jsonb_build_object('pode', false, 'motivo', 'compra_inexistente'); end if;
  if c.via_bonus or c.status <> 'ativo' then return jsonb_build_object('pode', false, 'motivo', 'compra_nao_ativa', 'status', c.status); end if;
  if c.garantia_reembolso_em is not null then return jsonb_build_object('pode', false, 'motivo', 'ja_reembolsada'); end if;
  if c.oferta_campanha is null then return jsonb_build_object('pode', false, 'motivo', 'sem_oferta_campanha'); end if;
  select * into o from produto_oferta_campanha where codigo = c.oferta_campanha and produto_tipo = c.produto_tipo and produto_id = c.produto_id;
  if not found or coalesce(o.garantia_dias, 0) <= 0 then return jsonb_build_object('pode', false, 'motivo', 'oferta_sem_garantia'); end if;
  if c.pago_em is null then return jsonb_build_object('pode', false, 'motivo', 'sem_data_de_pagamento'); end if;
  if now() > c.pago_em + make_interval(days => o.garantia_dias) then
    return jsonb_build_object('pode', false, 'motivo', 'fora_do_prazo', 'dias', o.garantia_dias, 'pago_em', c.pago_em); end if;
  if coalesce(c.gateway, '') not in ('mercadopago', 'asaas') or c.gateway_payment_id is null then
    return jsonb_build_object('pode', false, 'motivo', 'gateway_nao_suportado', 'gateway', c.gateway); end if;
  return jsonb_build_object('pode', true, 'dias', o.garantia_dias, 'valor', c.valor, 'pagamento', c.gateway_payment_id, 'gateway', c.gateway, 'pago_em', c.pago_em);
end; $$;
update public.regra_negocio set valor = jsonb_set(valor, '{gateway}', '["mercadopago","asaas"]'::jsonb)
 where chave = 'produto.garantia_campanha';
