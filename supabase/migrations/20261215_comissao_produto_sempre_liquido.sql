-- 15/12 (dono: "o repasse é do líquido e não do bruto"). confirmar_compra_produto usava o valor BRUTO quando a compra
-- chegava sem valor_liquido (todo curso/e-book pago no Mercado Pago, e falha de leitura no Asaas). Agora desconta a
-- tarifa do gateway. Troca só a linha da base, sobre a definição vigente; aborta se ela não for a esperada.
do $mig$
declare
  v_def text := pg_get_functiondef('public.confirmar_compra_produto(uuid,text,text)'::regprocedure);
  v_de constant text := 'then least(v_liquido, v_valor) else v_valor end;';
  v_para constant text := 'then least(v_liquido, v_valor)
                 when p_gateway = ''asaas'' then liquido_padrao_asaas(v_valor, ''cartao'', 12)
                 else round(coalesce(v_valor, 0) * (1 - 0.0498), 2) end;  -- 15/12: sem líquido, desconta a tarifa (nunca o bruto)';
begin
  if position(v_para in v_def) > 0 then return; end if;
  if (length(v_def) - length(replace(v_def, v_de, ''))) / length(v_de) <> 1 then
    raise exception 'linha da base não encontrada em confirmar_compra_produto';
  end if;
  execute replace(v_def, v_de, v_para);
end $mig$;

-- A regra passa a dizer o que vale em todos os gateways.
update public.regra_negocio
   set descricao = 'Base de TODA comissão = valor LÍQUIDO (dono, 15/12). Produto via Asaas: bruto menos a tarifa PADRÃO do Asaas (desconto de tarifa do bônus de afiliado fica com a empresa). Mercado Pago, mensalidade, assessoria e êxito: líquido real informado pelo gateway. Sem o líquido real, desconta a tarifa do gateway — nunca o bruto.',
       aplicada_por = array['liquido_padrao_asaas','compra_registrar_liquido','confirmar_compra_produto']
 where chave = 'comissao.liquido_tarifa_padrao';

-- A função cita a regra pelo nome (auditoria_regras_negocio cobra).
do $mig$
declare v_def text := pg_get_functiondef('public.confirmar_compra_produto(uuid,text,text)'::regprocedure);
begin
  if position('comissao.liquido_tarifa_padrao' in v_def) > 0 then return; end if;
  if position('comissao.split_asaas_direto, comissao.coproducao' in v_def) = 0 then raise exception 'cabeçalho de regras não encontrado'; end if;
  execute replace(v_def, 'comissao.split_asaas_direto, comissao.coproducao', 'comissao.split_asaas_direto, comissao.coproducao, comissao.liquido_tarifa_padrao');
end $mig$;
