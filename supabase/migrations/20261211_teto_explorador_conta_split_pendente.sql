-- TETO DO EXPLORADOR CONTA O SPLIT JÁ PROMETIDO EM COBRANÇA ABERTA (11/12, pendência #630).
-- O teto de R$ 2.500/mês de quem não é pagante (regra saque.teto_sem_nf) só olhava o que JÁ caiu como saque
-- (`saque_sacado_na_janela`). O split é decidido na hora de gerar a cobrança, mas só vira lançamento quando ela é paga:
-- três boletos abertos no mesmo dia passavam, cada um, com o saldo de ontem, e juntos estouravam o teto direto na
-- carteira do parceiro, sem nota fiscal. Agora o que está prometido em cobrança PENDENTE (últimos 7 dias: boleto vence
-- em 3, cartão compensa em até 2) entra na conta, menos a própria compra (regerar a mesma cobrança não conta duas vezes).
-- Regra de negócio aplicada aqui: comissao.split_asaas_direto

create or replace function public.split_previsto_pendente(p_benef uuid, p_exceto uuid default null)
returns numeric
language sql
stable
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto
  select coalesce(sum(v), 0)::numeric from (
    select round(c.valor * c.split_pct / 100.0, 2) v
      from compras_produtos c join parceiro_split s on s.wallet_id = c.split_wallet_id and s.user_id = p_benef
     where c.status = 'pendente' and c.criado_em > now() - interval '7 days'
       and c.id is distinct from p_exceto and coalesce(c.split_pct, 0) > 0
    union all
    select (e->>'valor')::numeric
      from compras_produtos c, jsonb_array_elements(coalesce(c.split_rede, '[]'::jsonb)) e
     where c.status = 'pendente' and c.criado_em > now() - interval '7 days'
       and c.id is distinct from p_exceto and e->>'user_id' = p_benef::text
  ) x
$$;

create or replace function public.split_para_compra(p_compra_id uuid)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto, comissao.coproducao
declare
  v_c record; v_ref uuid; v_role text; v_wallet text; v_regra jsonb; v_teto numeric; v_est numeric;
begin
  select valor into v_regra from regra_negocio where chave = 'comissao.split_asaas_direto' and ativo;
  if v_regra is null or not coalesce((v_regra->>'ativo')::boolean, true) then return jsonb_build_object('ok', false, 'motivo', 'regra_desligada'); end if;

  select user_id, valor, ref_codigo, coalesce(comissao_pct, 0) pct, produto_id into v_c from compras_produtos where id = p_compra_id;
  if v_c.user_id is null then return jsonb_build_object('ok', false, 'motivo', 'compra_inexistente'); end if;
  if coalesce(v_c.ref_codigo, '') = '' or v_c.pct <= 0 then return jsonb_build_object('ok', false, 'motivo', 'sem_indicante'); end if;

  select id, role into v_ref, v_role from perfis where codigo_indicacao = v_c.ref_codigo and id <> v_c.user_id limit 1;
  if v_ref is null then return jsonb_build_object('ok', false, 'motivo', 'sem_indicante'); end if;
  if exists (select 1 from coprodutor_do_produto(v_c.produto_id) c where c.beneficiario_id = v_ref) then
    return jsonb_build_object('ok', false, 'motivo', 'indicante_e_coprodutor');
  end if;
  select wallet_id into v_wallet from parceiro_split where user_id = v_ref and ativo;
  if coalesce(v_wallet, '') = '' then return jsonb_build_object('ok', false, 'motivo', 'sem_carteira'); end if;
  if not coalesce((parceiro_split_apto(v_ref)->>'apto')::boolean, false) then
    return jsonb_build_object('ok', false, 'motivo', 'parceiro_fora_das_regras_do_saque');
  end if;

  v_teto := coalesce((regra('saque.teto_sem_nf')->>'valor')::numeric, 2500);
  v_est := round(v_c.valor * v_c.pct / 100.0, 2);
  if v_role not in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual')
     and saque_sacado_na_janela(v_ref) + split_previsto_pendente(v_ref, p_compra_id) + v_est > v_teto then
    return jsonb_build_object('ok', false, 'motivo', 'teto_mes_sem_plano_pago');
  end if;

  return jsonb_build_object('ok', true, 'wallet_id', v_wallet, 'pct', v_c.pct, 'parceiro_id', v_ref,
                            'valor_estimado', v_est);
end $$;

create or replace function public.rede_split_previsto(p_compra_id uuid, p_base numeric)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto, comissao.rede_escopo
declare
  v_c record; v_ref uuid; v_regra jsonb; v_teto numeric; v_out jsonb := '[]'::jsonb; r record;
begin
  select valor into v_regra from regra_negocio where chave = 'comissao.split_asaas_direto' and ativo;
  if v_regra is null or not coalesce((v_regra->>'ativo')::boolean, true)
     or not coalesce((v_regra->>'inclui_rede')::boolean, false) then return v_out; end if;
  select user_id, ref_codigo, coalesce(comissao_pct,0) pct, produto_tipo into v_c from compras_produtos where id = p_compra_id;
  if v_c.produto_tipo is distinct from 'curso' or coalesce(v_c.ref_codigo,'') = '' or v_c.pct <= 0 or coalesce(p_base,0) <= 0 then
    return v_out;
  end if;
  select id into v_ref from perfis where codigo_indicacao = v_c.ref_codigo and id <> v_c.user_id limit 1;
  if v_ref is null then return v_out; end if;
  v_teto := coalesce((regra('saque.teto_sem_nf')->>'valor')::numeric, 2500);

  for r in
    select k.beneficiario, sum(k.valor) valor, s.wallet_id, p.role
      from rede_curso_calcular(v_ref, p_base) k
      join parceiro_split s on s.user_id = k.beneficiario and s.ativo
      join perfis p on p.id = k.beneficiario
     group by k.beneficiario, s.wallet_id, p.role
  loop
    continue when not coalesce((parceiro_split_apto(r.beneficiario)->>'apto')::boolean, false);
    if r.role in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual')
       or saque_sacado_na_janela(r.beneficiario) + split_previsto_pendente(r.beneficiario, p_compra_id) + r.valor <= v_teto then
      v_out := v_out || jsonb_build_object('user_id', r.beneficiario, 'wallet_id', r.wallet_id, 'valor', round(r.valor, 2));
    end if;
  end loop;
  return v_out;
end; $$;
