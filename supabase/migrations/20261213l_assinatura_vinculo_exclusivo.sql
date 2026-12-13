-- ASSINATURA DO CLIENTE DA HOMIO: SÓ COMISSÃO NO SALDO, E ELA SOBREVIVE AO ENCERRAMENTO (13/12, dono): "Assinaturas
-- sem split, só comissão no saldo". O split já é só de produto (comissao.split_asaas_direto); a assinatura paga o
-- nível 1 (25%) no saldo por distribuir_comissao_rede. A brecha: a rede só paga upline ATIVO, adimplente e com plano
-- em dia — encerrada a parceria (conta desativada, ou papel explorador com plano vencido), a comissão pulava o
-- lançador e subia para o nível de cima. Agora o upline direto de cliente com origem em comissao.vinculo_exclusivo
-- recebe o nível 1 mesmo assim (continua exigindo papel que pode ganhar comissão e o aceite do termo de parceiro).

update public.regra_negocio
   set valor = valor || jsonb_build_object('assinatura', 'comissão no saldo, sem split; vale também após o encerramento'),
       aplicada_por = array['comprar_produto_iniciar', 'distribuir_comissao_rede'],
       atualizado_em = now()
 where chave = 'comissao.vinculo_exclusivo';

do $mig$
declare
  d text := pg_get_functiondef('public.distribuir_comissao_rede(uuid,text,numeric,text)'::regprocedure);
  trocas text[][] := array[
    array['-- Regra de negócio aplicada aqui: comissao.sem_parceiro_vai_para_empresa',
          '-- Regra de negócio aplicada aqui: comissao.sem_parceiro_vai_para_empresa, comissao.vinculo_exclusivo'],
    array['  v_empresa uuid := (select empresa_uid from public.rank_config where id = 1);',
          E'  v_empresa uuid := (select empresa_uid from public.rank_config where id = 1);\n'
          || E'  -- comissao.vinculo_exclusivo: o upline direto de cliente da Homio recebe o nível 1 mesmo inativo/com plano vencido.\n'
          || E'  v_exclusivo boolean := exists (select 1 from public.perfis c, public.regra_negocio r\n'
          || E'                                  where c.id = p_comprador and r.chave = ''comissao.vinculo_exclusivo'' and r.ativo\n'
          || E'                                    and r.valor->''origens'' ? coalesce(c.indicacao_origem, ''''));'],
    array[E'       and coalesce(v_ativo, true) and v_inad is null and (v_venc is null or v_venc >= current_date))\n',
          E'       and coalesce(v_ativo, true) and v_inad is null and (v_venc is null or v_venc >= current_date))\n'
          || E'       or (v_hops = 1 and v_exclusivo and public.pode_ganhar_comissao(v_role) and v_aceite is not null)\n']
  ];
  i int;
begin
  if position('comissao.vinculo_exclusivo' in d) > 0 then
    raise notice 'distribuir_comissao_rede já tem o vínculo exclusivo; nada a fazer';
    return;
  end if;
  for i in 1 .. array_length(trocas, 1) loop
    if (length(d) - length(replace(d, trocas[i][1], ''))) / length(trocas[i][1]) <> 1 then
      raise exception 'trecho % não aparece exatamente uma vez: %', i, trocas[i][1];
    end if;
    d := replace(d, trocas[i][1], trocas[i][2]);
  end loop;
  execute d;
end
$mig$;
