-- COMPRA DE PRODUTO: CORRIDA NA CONFIRMAÇÃO E ATRIBUIÇÃO NA REUTILIZAÇÃO (13/12, bug bounty de dinheiro).
--
-- 1) confirmar_compra_produto: duas confirmações simultâneas da mesma compra (ex.: pagamento do Asaas e do Mercado
--    Pago da mesma compra, ou dois eventos ao mesmo tempo) liam 'pendente' e as DUAS seguiam: a segunda fazia o
--    update pendente→ativo sem alcançar linha nenhuma e mesmo assim creditava. Com pagamentos diferentes o origem_id
--    da comissão muda (`<pag>-prod`), então a comissão saía em dobro; em qualquer caso o plano era concedido duas
--    vezes. Agora: update que não alcançou linha = outra confirmação chegou antes → devolve ja_ativo, sem creditar.
--    E o ja_ativo passa a devolver o gateway_payment_id gravado: o webhook compara com o pagamento que chegou e, se
--    for outro, manda para a conferência (pagamento em dobro, antes aceito em silêncio).
--
-- 2) comprar_produto_iniciar: a compra pendente das últimas 2 h era reaproveitada sem comparar o indicante. Quem
--    gerava a cobrança por ?ref=ABC e voltava pelo anúncio do Google Shopping (canal próprio) pagava a compra antiga,
--    e ABC recebia comissão e split (contra comissao.canal_proprio); no sentido inverso o parceiro perdia a venda.
--    Agora só reaproveita se o ref_codigo for o mesmo. O canal próprio não tem coluna própria: ele se expressa como
--    ref_codigo nulo, então a mesma comparação o cobre.
--
-- Troca de trecho sobre o corpo VIGENTE (pg_get_functiondef), com trava: trecho ausente ou repetido = a migração aborta.

do $mig$
declare
  d text := pg_get_functiondef('public.confirmar_compra_produto(uuid,text,text)'::regprocedure);
  trocas text[][] := array[
    array['if v_status = ''ativo'' then return jsonb_build_object(''ok'',true,''ja_ativo'',true,''produto_tipo'',v_tipo,''produto_id'',v_prod,''valor'',v_valor); end if;',
          'if v_status = ''ativo'' then return jsonb_build_object(''ok'',true,''ja_ativo'',true,''produto_tipo'',v_tipo,''produto_id'',v_prod,''valor'',v_valor,'
          || '''gateway_payment_id'',(select cp.gateway_payment_id from compras_produtos cp where cp.id = p_compra_id)); end if;'],
    array[E'    where id = p_compra_id and status=''pendente'';\n',
          E'    where id = p_compra_id and status=''pendente'';\n'
          || E'  -- 13/12: outra confirmação chegou antes (corrida). Sem isto as duas creditavam e concediam o plano.\n'
          || E'  if not found then\n'
          || E'    return jsonb_build_object(''ok'',true,''ja_ativo'',true,''corrida'',true,''produto_tipo'',v_tipo,''produto_id'',v_prod,''valor'',v_valor,\n'
          || E'                              ''gateway_payment_id'',(select cp.gateway_payment_id from compras_produtos cp where cp.id = p_compra_id));\n'
          || E'  end if;\n']
  ];
  i int;
begin
  if position('''corrida'',true' in d) > 0 then
    raise notice 'confirmar_compra_produto já trata a corrida; nada a fazer';
  else
    for i in 1 .. array_length(trocas, 1) loop
      if (length(d) - length(replace(d, trocas[i][1], ''))) / length(trocas[i][1]) <> 1 then
        raise exception 'confirmar_compra_produto: trecho % não aparece exatamente uma vez: %', i, trocas[i][1];
      end if;
      d := replace(d, trocas[i][1], trocas[i][2]);
    end loop;
    execute d;
  end if;
end
$mig$;

do $mig$
declare
  d text := pg_get_functiondef('public.comprar_produto_iniciar(uuid,text,uuid,text,jsonb)'::regprocedure);
  de text := E'      and oferta_campanha is not distinct from v_cod\n';
  para text := E'      and oferta_campanha is not distinct from v_cod\n'
            || E'      and ref_codigo is not distinct from v_ref_cod   -- 13/12: atribuição diferente = compra nova\n';
begin
  if position('ref_codigo is not distinct from v_ref_cod' in d) > 0 then
    raise notice 'comprar_produto_iniciar já compara o indicante; nada a fazer';
    return;
  end if;
  if (length(d) - length(replace(d, de, ''))) / length(de) <> 1 then
    raise exception 'comprar_produto_iniciar: trecho não aparece exatamente uma vez: %', de;
  end if;
  execute replace(d, de, para);
end
$mig$;
