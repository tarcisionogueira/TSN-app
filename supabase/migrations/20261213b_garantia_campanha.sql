-- Garantia da oferta de CAMPANHA (dono, 13/12). A palestra do PPA7D promete garantia incondicional de 15 dias; a regra
-- geral (garantia.ancora_7d) é a de 7 dias do CDC e cuida de PLANO, não de curso. Decisão do dono: honrar os 15 dias
-- para quem comprou com o código da campanha, mas o reembolso só é EFETIVADO pelo dono ou pelo Romualdo
-- (app_config.garantia_efetivadores). Ninguém mais, nem o cliente, nem a IA, nem outro membro da equipe.
-- O estorno sai pelo Mercado Pago (api/garantia-produto-reembolsar.js); o webhook do MP revoga o acesso
-- (estornar_compra_produto), como em qualquer reembolso.
alter table public.produto_oferta_campanha add column if not exists garantia_dias int;
alter table public.compras_produtos
  add column if not exists garantia_reembolso_por uuid,
  add column if not exists garantia_reembolso_em timestamptz,
  add column if not exists garantia_motivo text;

insert into public.app_config (key, value)
values ('garantia_efetivadores', '["92c713f3-1f1a-4758-bab2-32e6c83da433","60aaf3fc-a4a1-4e42-9b73-10ae79833f18"]')
on conflict (key) do update set value = excluded.value;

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
  if coalesce(c.gateway, '') <> 'mercadopago' or c.gateway_payment_id is null then
    return jsonb_build_object('pode', false, 'motivo', 'gateway_nao_suportado', 'gateway', c.gateway); end if;
  return jsonb_build_object('pode', true, 'dias', o.garantia_dias, 'valor', c.valor, 'pagamento', c.gateway_payment_id, 'pago_em', c.pago_em);
end; $$;
revoke all on function public.garantia_campanha_avaliar(uuid, uuid) from public, anon, authenticated;
grant execute on function public.garantia_campanha_avaliar(uuid, uuid) to service_role;

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('produto.garantia_campanha', '{"efetivadores": "app_config.garantia_efetivadores", "gateway": "mercadopago"}'::jsonb,
  'Garantia da oferta de campanha (produto_oferta_campanha.garantia_dias; PALESTRA-PPA7D = 15 dias a partir do pagamento, como prometido na palestra). Reembolso integral, efetivado SOMENTE pelo dono ou pelo Romualdo (app_config.garantia_efetivadores), pelo botão do Admin; o webhook do MP revoga o acesso.',
  array['garantia_campanha_avaliar'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, aplicada_por = excluded.aplicada_por;

update public.produto_oferta_campanha set garantia_dias = 15 where codigo = 'PALESTRA-PPA7D';
