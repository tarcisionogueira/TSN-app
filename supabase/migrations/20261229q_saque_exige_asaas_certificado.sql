-- TRAVA PARA TODO PARCEIRO COM VALOR A RECEBER (29/12, dono + contador): sem conta Asaas da empresa com certificado
-- digital conferida, não há repasse nem saque de comissão. Vale nas DUAS portas do saque. Equipe fica de fora, como no
-- KYC. Nasce DESLIGADA: liga junto com o termo de parceria que traz a cláusula.
insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo) values (
  'saque.exige_asaas_certificado', '{}'::jsonb,
  'Dono, 29/12: todo parceiro com valor a receber precisa da conta Asaas da empresa conferida (certificado digital e inscrição municipal). Sem isso o valor fica no saldo e o saque não abre. Não alcança a equipe.',
  array['saque_avaliar', 'solicitar_saque_pj_pendente'], false)
on conflict (chave) do nothing;

do $mig$
declare d text; a text;
begin
  d := pg_get_functiondef('public.saque_avaliar(uuid,numeric)'::regprocedure);
  if position('exige_asaas_certificado' in d) = 0 then
    a := E'  if v_acima\n     and coalesce((public.regra(''saque.acima_do_teto'')->>''exige_pagante'')';
    if position(a in d) = 0 then raise exception 'saque_avaliar mudou de forma'; end if;
    execute replace(d, a,
      E'  if exists (select 1 from public.regra_negocio where chave = ''saque.exige_asaas_certificado'' and ativo)\n'
      || E'     and not v_equipe and not public.parceiro_fiscal_ok(p_user_id) then\n'
      || E'    v_faltando := array_append(v_faltando, ''conta Asaas da empresa com certificado digital conferida'');\n  end if;\n\n' || a);
  end if;

  d := pg_get_functiondef('public.solicitar_saque_pj_pendente(uuid,numeric)'::regprocedure);
  if position('exige_asaas_certificado' in d) = 0 then
    a := '  if array_length(v_faltando,1) > 0 then';
    if position(a in d) = 0 then raise exception 'solicitar_saque_pj_pendente mudou de forma'; end if;
    execute replace(d, a,
      E'  if exists (select 1 from public.regra_negocio where chave = ''saque.exige_asaas_certificado'' and ativo)\n'
      || E'     and not (v_perfil.role = any ((array[''admin'',''analista'',''advogado'',''afiliado'',''leiloeiro'']\n'
      || E'              || case when coalesce((public.regra(''comissao.consultor_como_parceiro'')->>''ativo'')::boolean, false)\n'
      || E'                      then array[]::text[] else array[''consultor''] end)))\n'
      || E'     and not public.parceiro_fiscal_ok(p_user_id) then\n'
      || E'    v_faltando := array_append(v_faltando,''conta Asaas da empresa com certificado digital conferida'');\n  end if;\n' || a);
  end if;
end $mig$;
