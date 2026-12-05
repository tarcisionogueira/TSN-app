-- COMISSÃO SOBRE O LÍQUIDO COM A TARIFA PADRÃO DO ASAAS (05/12, decisão do dono).
-- A empresa abre contas no Asaas pelo link de AFILIADO e ganha bônus = desconto nas tarifas DELA.
-- Esse bônus é da empresa: o líquido que serve de base à comissão do parceiro desconta a tarifa
-- PADRÃO (tabela abaixo), não a tarifa real com desconto. Sem isso o `netValue` do Asaas subiria
-- com o bônus e a diferença iria para o parceiro.
-- A tabela é DADO (regra_negocio), não código: mudou a tarifa do Asaas, atualiza aqui.

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('comissao.liquido_tarifa_padrao',
        '{"boleto_fixo":1.99,"cartao_fixo":0.49,"cartao_avista_pct":2.99,"cartao_2a6_pct":3.49,"cartao_7a12_pct":3.99}'::jsonb,
        'Base da comissão de produto via Asaas = valor bruto menos a tarifa PADRÃO do Asaas. Desconto de tarifa (bônus de afiliado) fica com a empresa.',
        array['liquido_padrao_asaas','compra_registrar_liquido'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

create or replace function public.liquido_padrao_asaas(p_bruto numeric, p_meio text, p_parcelas int default 1)
returns numeric
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare t jsonb; v_pct numeric := 0; v_fixo numeric := 0; n int := greatest(coalesce(p_parcelas, 1), 1);
begin
  if coalesce(p_bruto, 0) <= 0 then return 0; end if;
  select valor into t from regra_negocio where chave = 'comissao.liquido_tarifa_padrao' and ativo;
  if t is null then raise exception 'regra comissao.liquido_tarifa_padrao ausente'; end if;
  if lower(coalesce(p_meio, '')) in ('cartao', 'credit_card') then
    v_fixo := coalesce((t->>'cartao_fixo')::numeric, 0);
    v_pct := case when n <= 1 then (t->>'cartao_avista_pct')::numeric
                  when n <= 6 then (t->>'cartao_2a6_pct')::numeric
                  else (t->>'cartao_7a12_pct')::numeric end;
  else
    v_fixo := coalesce((t->>'boleto_fixo')::numeric, 0);
  end if;
  return greatest(round(p_bruto - p_bruto * coalesce(v_pct, 0) / 100.0 - v_fixo, 2), 0);
end $function$;

-- Só o servidor (webhook com service key) grava o líquido da compra.
create or replace function public.compra_registrar_liquido(p_compra_id uuid, p_bruto numeric, p_meio text, p_parcelas int default 1)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_liq numeric; v_n int;
begin
  if coalesce(auth.role(), '') <> 'service_role' then raise exception 'somente o servidor'; end if;
  -- regra comissao.liquido_tarifa_padrao: base = bruto - tarifa PADRÃO (via liquido_padrao_asaas)
  v_liq := liquido_padrao_asaas(p_bruto, p_meio, p_parcelas);
  if v_liq <= 0 then return jsonb_build_object('ok', false, 'erro', 'liquido_zero'); end if;
  update compras_produtos set valor_liquido = v_liq where id = p_compra_id and status = 'pendente';
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', v_n > 0, 'valor_liquido', v_liq, 'linhas', v_n);
end $function$;

-- O que a tela de saque mostra ao parceiro: se ele já recebe por split e o link de afiliado Asaas.
create or replace function public.asaas_split_info()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  select jsonb_build_object(
    'split_ativo', exists (select 1 from parceiro_split s where s.user_id = auth.uid() and s.ativo),
    'link_afiliado', (select nullif(trim(value), '') from app_config where key = 'asaas_link_afiliado'));
$function$;
