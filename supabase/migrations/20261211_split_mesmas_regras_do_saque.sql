-- SPLIT DO ASAAS SEGUE AS MESMAS REGRAS DO SAQUE (dono, 11/12): "Obrigatoriamente tem que ser CNPJ, vinculado à pessoa
-- titular da conta que fez a indicação, no caso o parceiro, e ter os termos aceitos."
-- Antes o split só olhava papel + aceite do termo de parceiro (qualquer versão): a carteira autocadastrada nascia ativa sem
-- conferência e podia ser de CPF ou de terceiro. Agora:
--   · parceiro_split_apto(): as exigências do saque_avaliar para parceiro — CNPJ + razão social, empresa VALIDADA (o CPF do
--     parceiro no quadro societário: pj_validada_em, sem revalidação pendente), identidade validada (saque.exige_kyc),
--     termos vigentes (saque.exige_termos_vigentes) e o aceite do termo de parceiro.
--   · checada no CADASTRO da carteira e de novo em CADA split (split_para_compra, rede_split_previsto,
--     coproducao_split_previsto): quem deixa de cumprir volta para o saldo (saque do dia 10), nunca recebe por fora da regra.
--   · carteira informada pelo parceiro nasce PAUSADA até a equipe conferir no Asaas que ela é do CNPJ validado;
--     a subconta criada pelo app usa o CNPJ do cadastro (api/asaas.js) e nasce ativa.
-- Regra de negócio aplicada aqui: comissao.split_asaas_direto (exige = mesmas_do_saque)

create or replace function public.parceiro_split_apto(p_user uuid)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
  -- Sem SECURITY DEFINER de propósito: quem chama com a chave de serviço (api/asaas.js) ou por função definer lê tudo;
  -- um cliente logado só enxerga o próprio perfil pela RLS. Regra de negócio aplicada aqui: comissao.split_asaas_direto, saque.destino_sempre_pj, saque.exige_kyc, saque.exige_termos_vigentes
declare v_p record; v_f text[] := '{}';
begin
  select role, cnpj, razao_social, pj_validada_em, pj_revalidacao_pendente, identidade_validada,
         termos_uso_versao, parceiro_aceite_em
    into v_p from perfis where id = p_user;
  if not found then return jsonb_build_object('apto', false, 'faltando', jsonb_build_array('perfil')); end if;
  if not pode_ganhar_comissao(v_p.role) then return jsonb_build_object('apto', false, 'faltando', jsonb_build_array('papel_sem_comissao')); end if;
  if v_p.parceiro_aceite_em is null then v_f := array_append(v_f, 'aceite do termo de parceiro'); end if;
  if coalesce((regra('saque.exige_termos_vigentes')->>'ativo')::boolean, true)
     and coalesce(v_p.termos_uso_versao, '') <> coalesce(regra('saque.exige_termos_vigentes')->>'versao', '') then
    v_f := array_append(v_f, 'aceite da versão atual dos Termos');
  end if;
  if coalesce((regra('saque.exige_kyc')->>'ativo')::boolean, true) and not coalesce(v_p.identidade_validada, false) then
    v_f := array_append(v_f, 'identidade validada (selfie + documento)');
  end if;
  if coalesce((regra('saque.destino_sempre_pj')->>'ativo')::boolean, true) then
    if coalesce(btrim(v_p.cnpj), '') = '' or coalesce(btrim(v_p.razao_social), '') = '' then
      v_f := array_append(v_f, 'empresa (CNPJ do qual você é sócio)');
    elsif v_p.pj_validada_em is null then
      v_f := array_append(v_f, 'empresa validada (seu CPF no quadro societário do CNPJ)');
    elsif coalesce(v_p.pj_revalidacao_pendente, false) then
      v_f := array_append(v_f, 'empresa revalidada (os dados divergiram na reconferência)');
    end if;
  end if;
  return jsonb_build_object('apto', cardinality(v_f) = 0, 'faltando', to_jsonb(v_f));
end $$;

create or replace function public.parceiro_carteira_elegivel(p_user uuid)
returns jsonb
language sql
stable
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto (mesmas exigências do saque, via parceiro_split_apto)
  select jsonb_build_object(
    'elegivel', coalesce((a->>'apto')::boolean, false),
    'ja_tem', exists (select 1 from parceiro_split s where s.user_id = p_user),
    'faltando', a->'faltando',
    'motivo', case when a->'faltando' ? 'papel_sem_comissao' then 'papel_sem_comissao'
                   when not coalesce((a->>'apto')::boolean, false) then 'requisitos_do_saque' end)
    from (select parceiro_split_apto(p_user) a) x;
$$;

create or replace function public.parceiro_carteira_registrar(p_user uuid, p_wallet text, p_origem text, p_account text default null)
returns jsonb
language plpgsql
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto
declare v_w text := lower(trim(coalesce(p_wallet, ''))); v_el jsonb; v_ativa boolean := p_origem = 'subconta';
begin
  if p_origem not in ('autocadastro', 'subconta') then return jsonb_build_object('ok', false, 'erro', 'origem_invalida'); end if;
  if v_w !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok', false, 'erro', 'carteira_invalida');
  end if;
  v_el := parceiro_carteira_elegivel(p_user);
  if v_el is null or not (v_el->>'elegivel')::boolean then
    return jsonb_build_object('ok', false, 'erro', coalesce(v_el->>'motivo', 'nao_elegivel'), 'faltando', v_el->'faltando');
  end if;
  if exists (select 1 from parceiro_split where lower(wallet_id) = v_w and user_id <> p_user) then
    return jsonb_build_object('ok', false, 'erro', 'carteira_de_outro_parceiro');
  end if;
  -- Carteira INFORMADA nasce pausada: só a equipe confirma no Asaas que ela é do CNPJ validado do parceiro.
  insert into parceiro_split (user_id, wallet_id, ativo, observacao, origem, asaas_account_id, atualizado_em)
  values (p_user, v_w, v_ativa,
          case when v_ativa then 'Conta Asaas criada pelo app com o CNPJ validado'
               else 'Informada pelo parceiro: conferir no Asaas se é do CNPJ validado antes de ativar' end,
          p_origem, nullif(p_account, ''), now())
  on conflict (user_id) do nothing;
  if not found then return jsonb_build_object('ok', false, 'erro', 'ja_cadastrada'); end if;
  return jsonb_build_object('ok', true, 'ativa', v_ativa);
end $$;

create or replace function public.asaas_split_info()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'split_ativo', exists (select 1 from parceiro_split s where s.user_id = auth.uid() and s.ativo),
    'tem_carteira', exists (select 1 from parceiro_split s where s.user_id = auth.uid()),
    'em_conferencia', exists (select 1 from parceiro_split s where s.user_id = auth.uid() and not s.ativo and s.validado_por is null),
    'origem', (select s.origem from parceiro_split s where s.user_id = auth.uid()),
    'elegivel', coalesce((el->>'elegivel')::boolean, false),
    'faltando', el->'faltando',
    'cnpj', (select p.cnpj from perfis p where p.id = auth.uid() and p.pj_validada_em is not null),
    'link_afiliado', (select nullif(trim(value), '') from app_config where key = 'asaas_link_afiliado'))
  from (select parceiro_carteira_elegivel(auth.uid()) el) x;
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
  -- Mesmas exigências do saque, conferidas na hora da venda (dono, 11/12). Sem elas, a comissão vai para o saldo.
  if not coalesce((parceiro_split_apto(v_ref)->>'apto')::boolean, false) then
    return jsonb_build_object('ok', false, 'motivo', 'parceiro_fora_das_regras_do_saque');
  end if;

  v_teto := coalesce((regra('saque.teto_sem_nf')->>'valor')::numeric, 2500);
  v_est := round(v_c.valor * v_c.pct / 100.0, 2);
  if v_role not in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual')
     and saque_sacado_na_janela(v_ref) + v_est > v_teto then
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
    -- Mesmas exigências do saque (dono, 11/12): fora delas, a parte da rede segue para o saldo.
    continue when not coalesce((parceiro_split_apto(r.beneficiario)->>'apto')::boolean, false);
    if r.role in ('top2','top2_anual','assessorado','assessorado_anual','clube','clube_anual')
       or saque_sacado_na_janela(r.beneficiario) + r.valor <= v_teto then
      v_out := v_out || jsonb_build_object('user_id', r.beneficiario, 'wallet_id', r.wallet_id, 'valor', round(r.valor, 2));
    end if;
  end loop;
  return v_out;
end; $$;

create or replace function public.coproducao_split_previsto(p_compra_id uuid, p_base numeric)
returns jsonb
language plpgsql
stable
set search_path = public
as $$
  -- Regra de negócio aplicada aqui: comissao.coproducao, comissao.split_asaas_direto
declare
  v_user uuid; v_prod uuid; v_benef uuid; v_pct numeric; v_min numeric; v_wallet text;
  v_val numeric; v_acum numeric; v_exc numeric;
begin
  select user_id, produto_id into v_user, v_prod from compras_produtos where id = p_compra_id;
  if v_prod is null or coalesce(p_base, 0) <= 0 then return jsonb_build_object('ok', false, 'motivo', 'parametros'); end if;
  select c.beneficiario_id, c.pct, coproducao_minimo(v_prod) into v_benef, v_pct, v_min from coprodutor_do_produto(v_prod) c;
  if v_benef is null then return jsonb_build_object('ok', false, 'motivo', 'sem_coproducao'); end if;
  if v_benef = v_user then return jsonb_build_object('ok', false, 'motivo', 'coprodutor_comprou'); end if;
  select wallet_id into v_wallet from parceiro_split where user_id = v_benef and ativo;
  if coalesce(v_wallet, '') = '' then return jsonb_build_object('ok', false, 'motivo', 'sem_carteira'); end if;
  -- Coprodutor também é parceiro: mesmas exigências do saque (dono, 11/12). Fora delas, a parte segue para a apuração no saldo.
  if not coalesce((parceiro_split_apto(v_benef)->>'apto')::boolean, false) then
    return jsonb_build_object('ok', false, 'motivo', 'parceiro_fora_das_regras_do_saque');
  end if;

  v_val := round(p_base * v_pct / 100.0, 2);
  v_acum := coproducao_acumulado_mes(v_benef, date_trunc('month', now())::date);
  v_exc := coproducao_excedente(v_acum, v_val, v_min);
  if v_exc <= 0 then
    return jsonb_build_object('ok', false, 'motivo', 'abaixo_do_minimo', 'acumulado', v_acum, 'minimo', v_min);
  end if;
  return jsonb_build_object('ok', true, 'wallet_id', v_wallet, 'beneficiario_id', v_benef, 'valor', v_exc,
                            'acumulado', v_acum, 'minimo', v_min);
end $$;

-- A regra passa a dizer o que exige, e quem a aplica.
update regra_negocio
   set valor = valor || '{"exige": "mesmas_do_saque"}'::jsonb,
       aplicada_por = (select array_agg(distinct x) from unnest(aplicada_por || array['parceiro_split_apto','coproducao_split_previsto']) x),
       descricao = descricao || ' Desde 11/12 (dono): o split exige as MESMAS condições do saque — CNPJ validado do próprio parceiro (CPF no quadro societário), identidade validada e termos vigentes; checado no cadastro da carteira e em cada venda. Carteira informada pelo parceiro nasce pausada até a equipe conferir no Asaas que é do CNPJ.'
 where chave = 'comissao.split_asaas_direto' and not (valor ? 'exige');
