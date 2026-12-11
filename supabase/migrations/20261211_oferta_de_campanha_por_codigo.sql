-- OFERTA DE CAMPANHA POR CÓDIGO (dono, 11/12): "o valor do treinamento Pronto para Arrematar em 7 Dias é 997 e não 397.
-- Esse valor é uma condição especial para a campanha em específico. Para quem for fazer uma compra avulsa, tem que ir
-- pelo valor cheio de 997."
--
-- A janela de oferta (oferta_preco/abre/fecha) vale para TODO MUNDO que abre a página; a condição de campanha tem de
-- valer só para quem chega pelo link da campanha. Por isso um CÓDIGO: o link da campanha leva `?oferta=<código>` e o
-- SERVIDOR confere o código (produto certo, ativo, dentro do prazo) antes de cobrar o preço especial. Sem código, ou com
-- código inválido/vencido, é o preço cheio. A tela só mostra; quem cobra é comprar_produto_iniciar.
-- O código viaja dentro de p_extras ({"oferta_campanha": "..."}) para não criar sobrecarga da RPC (trocar a assinatura
-- exigiria DROP da função antiga, que fica com o dono): o laço dos extras ignora item sem tipo/id.
-- Regra de negócio aplicada aqui: produto.oferta_campanha

create table if not exists public.produto_oferta_campanha (
  codigo        text primary key check (codigo = upper(codigo) and codigo ~ '^[A-Z0-9-]{3,40}$'),
  produto_tipo  text not null check (produto_tipo in ('curso', 'ebook')),
  produto_id    uuid not null,
  preco         numeric(12,2) not null check (preco > 0),
  abre_em       timestamptz,
  fecha_em      timestamptz,
  ativo         boolean not null default true,
  descricao     text,
  criado_em     timestamptz not null default now()
);
alter table public.produto_oferta_campanha enable row level security;
-- Sem política: só o servidor e as funções abaixo leem. O cliente nunca lista os códigos.

alter table public.compras_produtos add column if not exists oferta_campanha text;

-- Preço de campanha do código para este produto, ou NULL (código inexistente, de outro produto, desligado, fora do prazo).
create or replace function public.produto_oferta_campanha_preco(p_codigo text, p_tipo text, p_id uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: produto.oferta_campanha
  select o.preco from produto_oferta_campanha o
   where o.codigo = upper(btrim(coalesce(p_codigo, ''))) and o.produto_tipo = p_tipo and o.produto_id = p_id and o.ativo
     and (o.abre_em is null or now() >= o.abre_em) and (o.fecha_em is null or now() < o.fecha_em)
     and coalesce((select r.ativo from regra_negocio r where r.chave = 'produto.oferta_campanha'), false)
$$;

-- Vitrine: o mesmo produto_preco_vigente, trocando o preço pelo da campanha quando o código vale.
create or replace function public.produto_preco_campanha(p_tipo text, p_id uuid, p_oferta text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: produto.oferta_campanha
declare v jsonb := produto_preco_vigente(p_tipo, p_id); v_c numeric; v_fecha timestamptz;
begin
  if v is null then return null; end if;
  v_c := produto_oferta_campanha_preco(p_oferta, p_tipo, p_id);
  if v_c is null then return v || jsonb_build_object('oferta_campanha', null); end if;
  select fecha_em into v_fecha from produto_oferta_campanha where codigo = upper(btrim(p_oferta));
  return v || jsonb_build_object('preco', v_c, 'em_janela', v_fecha is not null, 'fecha_em', v_fecha,
                                 'aguardando', false, 'encerrada', false, 'oferta_campanha', upper(btrim(p_oferta)));
end $$;
grant execute on function public.produto_preco_campanha(text, uuid, text) to anon, authenticated;

create or replace function public.comprar_produto_iniciar(p_user_id uuid, p_produto_tipo text, p_produto_id uuid, p_ref text default null, p_extras jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: produto.order_bump, produto.janela_oferta,
  -- produto.concede_plano, comissao.atribuicao_produto, produto.oferta_campanha
declare
  v_titulo text; v_preco numeric; v_com numeric; v_ativo boolean; v_gratis text[];
  v_role text; v_ref_cod text; v_compra_id uuid; v_bumps jsonb; v_upsell jsonb; v_ofertas jsonb;
  v_item jsonb; v_et text; v_eid uuid; v_epreco numeric; v_eativo boolean;
  v_desc numeric; v_cobrado numeric; v_extras_ok jsonb := '[]'::jsonb; v_total numeric;
  v_vig jsonb; v_oferta jsonb; v_ep text; v_em int;
  v_concede_plano_principal text; v_rank_produto int; v_rank_atual int;
  v_concede_meses int; v_desc_pro numeric := 0; v_sem_concessao boolean := false; v_mensal numeric;
  v_cod text; v_camp numeric;
begin
  if p_user_id is null then return jsonb_build_object('ok',false,'erro','sem_usuario'); end if;
  if p_produto_tipo not in ('ebook','curso') then return jsonb_build_object('ok',false,'erro','tipo'); end if;

  if p_produto_tipo = 'ebook' then
    select titulo, coalesce(comissao_pct,0), coalesce(ativo,false), coalesce(planos_gratis,'{}'), coalesce(bump_produtos,'[]'::jsonb), coalesce(upsell_produtos,'[]'::jsonb), nullif(concede_plano,''), concede_meses
      into v_titulo, v_com, v_ativo, v_gratis, v_bumps, v_upsell, v_concede_plano_principal, v_concede_meses from ebooks_admin where id = p_produto_id;
  else
    select titulo, coalesce(comissao_pct,0), coalesce(ativo,false), coalesce(planos_gratis,'{}'), coalesce(bump_produtos,'[]'::jsonb), coalesce(upsell_produtos,'[]'::jsonb), nullif(concede_plano,''), concede_meses, coalesce(desconto_investidor_pro_pct,0)
      into v_titulo, v_com, v_ativo, v_gratis, v_bumps, v_upsell, v_concede_plano_principal, v_concede_meses, v_desc_pro from cursos_admin where id = p_produto_id;
  end if;
  v_ofertas := coalesce(v_bumps,'[]'::jsonb) || coalesce(v_upsell,'[]'::jsonb);

  if v_titulo is null or not v_ativo then return jsonb_build_object('ok',false,'erro','indisponivel'); end if;

  v_vig := produto_preco_vigente(p_produto_tipo, p_produto_id);
  v_preco := coalesce((v_vig->>'preco')::numeric, 0);

  -- Condição de CAMPANHA (11/12): só com o código do link da campanha, conferido aqui. Inválido = preço cheio.
  if jsonb_typeof(coalesce(p_extras,'[]'::jsonb)) = 'array' then
    select upper(btrim(e->>'oferta_campanha')) into v_cod
      from jsonb_array_elements(p_extras) e
     where jsonb_typeof(e) = 'object' and coalesce(btrim(e->>'oferta_campanha'), '') <> ''
     limit 1;
  end if;
  if v_cod is not null then
    v_camp := produto_oferta_campanha_preco(v_cod, p_produto_tipo, p_produto_id);
    if v_camp is not null then v_preco := v_camp; else v_cod := null; end if;
  end if;

  if v_preco <= 0 then return jsonb_build_object('ok',false,'erro','gratuito'); end if;

  select coalesce(role,'explorador') into v_role from perfis where id = p_user_id;
  v_role := coalesce(v_role,'explorador');

  if v_concede_plano_principal is not null then
    v_rank_produto := case v_concede_plano_principal when 'top2' then 1 when 'assessorado' then 2 when 'clube' then 3 else null end;
    v_rank_atual := case v_role
      when 'explorador' then 0 when 'top2' then 1 when 'top2_anual' then 1
      when 'assessorado' then 2 when 'assessorado_anual' then 2
      when 'clube' then 3 when 'clube_anual' then 3 else null end;
    if v_rank_produto is not null and v_rank_atual is not null and v_rank_atual > v_rank_produto then
      return jsonb_build_object('ok',false,'erro','plano_ja_superior');
    end if;
    if p_produto_tipo = 'curso' and v_rank_produto is not null and v_rank_atual = v_rank_produto
       and coalesce(v_concede_meses,0) > 0 then
      select preco into v_mensal from planos_config where plano_key = v_concede_plano_principal;
      if v_mensal is null or v_mensal <= 0 then
        return jsonb_build_object('ok',false,'erro','preco_plano_ilegivel');
      end if;
      v_preco := round(v_preco - v_concede_meses * v_mensal, 2);
      if v_preco <= 0 then return jsonb_build_object('ok',false,'erro','plano_ja_superior'); end if;
      v_sem_concessao := true;
    end if;
  end if;

  if p_produto_tipo = 'curso' and v_role in ('top2','top2_anual') and not v_sem_concessao
     and not (v_role = any(v_gratis) or 'top2_anual' = any(v_gratis))
     and not exists (select 1 from compras_produtos where user_id=p_user_id and produto_tipo=p_produto_tipo and produto_id=p_produto_id and status='ativo') then
    if v_desc_pro > 0 then v_preco := round(v_preco * (1 - least(v_desc_pro,100)/100.0), 2); end if;
    if v_preco <= 0 then return jsonb_build_object('ok',true,'ja_tem',true); end if;
  elsif v_role in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual','consultor','analista','advogado','admin')
     and not v_sem_concessao and not (p_produto_tipo = 'curso' and v_role in ('top2','top2_anual'))
     or v_role = any(v_gratis)
     or (v_role = 'top2' and 'top2_anual' = any(v_gratis))
     or exists (select 1 from compras_produtos where user_id=p_user_id and produto_tipo=p_produto_tipo and produto_id=p_produto_id and status='ativo')
  then
    return jsonb_build_object('ok',true,'ja_tem',true);
  end if;

  v_total := v_preco;

  if jsonb_typeof(coalesce(p_extras,'[]'::jsonb)) = 'array' then
    for v_item in select * from jsonb_array_elements(p_extras) loop
      continue when jsonb_typeof(v_item) <> 'object';
      v_et := nullif(v_item->>'tipo','');
      begin v_eid := (v_item->>'id')::uuid; exception when others then v_eid := null; end;
      continue when v_et is null or v_et not in ('curso','ebook') or v_eid is null or v_eid = p_produto_id;

      select b into v_oferta
        from jsonb_array_elements(v_ofertas) b
       where b->>'id' = v_eid::text and b->>'tipo' = v_et
       limit 1;
      continue when not found;
      v_desc := least(greatest(coalesce((v_oferta->>'desconto_pct')::numeric, 0), 0), 90);

      if v_et = 'ebook' then
        select coalesce(ativo,false), concede_plano, concede_meses
          into v_eativo, v_ep, v_em from ebooks_admin where id = v_eid;
      else
        select coalesce(ativo,false), concede_plano, concede_meses
          into v_eativo, v_ep, v_em from cursos_admin where id = v_eid;
      end if;
      if coalesce(v_oferta->>'concede_plano','') <> '' then
        v_ep := v_oferta->>'concede_plano';
        begin v_em := nullif(v_oferta->>'concede_meses','')::int; exception when others then v_em := null; end;
      end if;

      v_epreco := coalesce((produto_preco_vigente(v_et, v_eid)->>'preco')::numeric, 0);
      continue when v_epreco is null or not coalesce(v_eativo,false) or v_epreco <= 0;
      continue when exists (select 1 from compras_produtos
                             where user_id=p_user_id and produto_id=v_eid and status='ativo');
      continue when exists (select 1 from jsonb_array_elements(v_extras_ok) x where x->>'id' = v_eid::text);

      v_cobrado := round(v_epreco * (1 - v_desc/100.0), 2);
      v_total := v_total + v_cobrado;
      v_extras_ok := v_extras_ok || jsonb_build_object(
        'tipo', v_et, 'id', v_eid, 'valor_cobrado', v_cobrado,
        'desconto_pct', v_desc, 'valor_cheio', v_epreco,
        'concede_plano', nullif(v_ep,''),
        'concede_meses', v_em);
    end loop;
  end if;

  if coalesce(p_ref,'') <> '' then
    select codigo_indicacao into v_ref_cod from perfis
      where codigo_indicacao = upper(p_ref) and id <> p_user_id limit 1;
  end if;
  if v_ref_cod is null then
    select up.codigo_indicacao into v_ref_cod
      from perfis c
      join perfis up on up.id = c.indicado_por
     where c.id = p_user_id
       and up.id <> p_user_id
       and coalesce(up.ativo, true)
       and coalesce(up.codigo_indicacao,'') <> ''
     limit 1;
  end if;

  select id into v_compra_id from compras_produtos
    where user_id=p_user_id and produto_tipo=p_produto_tipo and produto_id=p_produto_id
      and status='pendente' and criado_em > now() - interval '2 hours'
      and coalesce(itens_extras,'[]'::jsonb) = v_extras_ok
      and valor = v_total and sem_concessao = v_sem_concessao
      and oferta_campanha is not distinct from v_cod
    order by criado_em desc limit 1;
  if v_compra_id is null then
    insert into compras_produtos (user_id, produto_tipo, produto_id, valor, status, ref_codigo, comissao_pct, itens_extras, sem_concessao, oferta_campanha)
      values (p_user_id, p_produto_tipo, p_produto_id, v_total, 'pendente', v_ref_cod, v_com, v_extras_ok, v_sem_concessao, v_cod)
      returning id into v_compra_id;
  end if;

  return jsonb_build_object('ok',true,'ja_tem',false,'compra_id',v_compra_id,'valor',v_total,
                            'titulo',v_titulo,'comissao_pct',v_com,'extras',v_extras_ok,
                            'sem_concessao', v_sem_concessao,
                            'oferta_campanha', v_cod,
                            'em_janela', coalesce((v_vig->>'em_janela')::boolean, false) or v_cod is not null);
end; $$;

insert into regra_negocio (chave, valor, descricao, ativo, aplicada_por)
values ('produto.oferta_campanha', '{"ativo": true}'::jsonb,
        'Condição especial de CAMPANHA (dono, 11/12): o preço especial vale só para quem chega pelo link da campanha (?oferta=<código>), conferido no servidor (produto, ativo, prazo). Compra avulsa, sem código, paga o preço cheio do cadastro. PPA7D: cheio R$ 997, campanha R$ 397.',
        true, array['comprar_produto_iniciar', 'produto_oferta_campanha_preco', 'produto_preco_campanha'])
on conflict (chave) do nothing;

-- PPA7D: preço cheio 997; a campanha (palestra) a 397 pelo código PALESTRA-PPA7D.
insert into produto_oferta_campanha (codigo, produto_tipo, produto_id, preco, descricao)
values ('PALESTRA-PPA7D', 'curso', '76a935f1-6a1c-4d87-bc20-33b1699db330', 397,
        'Condição especial da campanha da palestra (lançamento PPA7D)')
on conflict (codigo) do nothing;
update cursos_admin set preco = 997 where id = '76a935f1-6a1c-4d87-bc20-33b1699db330' and preco = 397;
