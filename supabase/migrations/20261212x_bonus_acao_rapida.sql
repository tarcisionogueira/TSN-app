-- Bônus de AÇÃO RÁPIDA da oferta de campanha (dono, 12/12). O pitch da palestra do PPA7D promete:
-- "as três primeiras pessoas que fizerem a inscrição vão receber mais 60 dias" de Investidor Pro (5 meses em vez de 3).
-- Promessa feita ao vivo precisa ser entregue pelo sistema, não lembrada à mão: configurado NA OFERTA
-- (produto_oferta_campanha), concedido quando a compra vira 'ativo', uma vez por compra, por ordem de confirmação.
alter table public.produto_oferta_campanha
  add column if not exists bonus_primeiros int,
  add column if not exists bonus_plano text,
  add column if not exists bonus_meses int;
alter table public.compras_produtos add column if not exists bonus_acao_rapida_em timestamptz;

create or replace function public.trg_bonus_acao_rapida()
returns trigger language plpgsql security definer set search_path to 'public' as $$
declare o record; ja int;
begin
  -- Regra de negócio aplicada aqui: produto.bonus_acao_rapida
  if new.via_bonus or new.oferta_campanha is null or new.bonus_acao_rapida_em is not null then return new; end if;
  if not (new.status = 'ativo' and coalesce(old.status, '') <> 'ativo') then return new; end if;
  if not coalesce((select r.ativo from regra_negocio r where r.chave = 'produto.bonus_acao_rapida'), false) then return new; end if;
  select * into o from produto_oferta_campanha
   where codigo = new.oferta_campanha and produto_tipo = new.produto_tipo and produto_id = new.produto_id;
  if not found or coalesce(o.bonus_primeiros, 0) <= 0 or o.bonus_plano is null or coalesce(o.bonus_meses, 0) <= 0 then return new; end if;
  -- duas confirmações no mesmo segundo não podem levar a 4ª vaga
  perform pg_advisory_xact_lock(hashtext('bonus_acao_rapida:' || o.codigo));
  select count(*) into ja from compras_produtos
   where oferta_campanha = o.codigo and bonus_acao_rapida_em is not null and id <> new.id;
  if ja >= o.bonus_primeiros then return new; end if;
  perform public.conceder_plano_usuario(new.user_id, o.bonus_plano, o.bonus_meses);
  update compras_produtos set bonus_acao_rapida_em = now() where id = new.id;
  return new;
end; $$;
revoke all on function public.trg_bonus_acao_rapida() from public, anon, authenticated;

create or replace trigger compras_produtos_zbonus_acao_rapida after update of status on public.compras_produtos
  for each row execute function public.trg_bonus_acao_rapida();

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('produto.bonus_acao_rapida', '{"por_ordem_de_confirmacao": true, "uma_vez_por_compra": true}'::jsonb,
  'Bônus de ação rápida da oferta de campanha: os N primeiros pagamentos CONFIRMADOS com o código ganham mais meses de plano (produto_oferta_campanha.bonus_primeiros/bonus_plano/bonus_meses). Os meses somam aos do curso (mesmo plano). PPA7D/PALESTRA-PPA7D: 3 primeiros, +2 meses de Investidor Pro (5 no total), como prometido na palestra.',
  array['trg_bonus_acao_rapida'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, aplicada_por = excluded.aplicada_por;

update public.produto_oferta_campanha set bonus_primeiros = 3, bonus_plano = 'top2', bonus_meses = 2
 where codigo = 'PALESTRA-PPA7D';
