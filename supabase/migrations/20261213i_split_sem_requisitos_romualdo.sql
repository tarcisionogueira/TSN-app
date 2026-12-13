-- SPLIT SEM OS REQUISITOS DO SAQUE PARA O ROMUALDO (13/12, dono): "vendas feitas a clientes vindo da Homio ou que
-- compram esse curso, ele deve receber o split". Os clientes dele são exatamente esses (indicado_por = ele com
-- origem lancador_homio, e os compradores do PPA7D pela regra comissao.cliente_do_produto), e ele é o coprodutor
-- do PPA7D. A carteira Asaas dele foi cadastrada pela equipe em 11/12 com a que ele mandou ao dono.
--
-- O que muda: parceiro_split_apto responde apto para quem está em `usuarios`, sem pedir aceite dos Termos atuais,
-- identidade validada nem CNPJ. O que NÃO muda: precisa de carteira ativa em parceiro_split; o teto mensal sem NF
-- (saque.teto_sem_nf) continua valendo para a parte de indicação (split_para_compra); o mínimo mensal da coprodução
-- continua; e o SAQUE do saldo não usa esta função, então segue com as exigências de sempre.

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values (
  'comissao.split_sem_requisitos',
  jsonb_build_object('usuarios', jsonb_build_array('60aaf3fc-a4a1-4e42-9b73-10ae79833f18')),
  'Parceiros listados recebem por split no Asaas sem os requisitos do saque (Termos vigentes, KYC, CNPJ). Continua exigindo carteira ativa; teto sem NF e mínimo da coprodução seguem valendo. Não afeta o saque.',
  array['parceiro_split_apto'],
  true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

do $mig$
declare
  d text := pg_get_functiondef('public.parceiro_split_apto(uuid)'::regprocedure);
  trocas text[][] := array[
    array['saque.exige_kyc, saque.exige_termos_vigentes',
          'saque.exige_kyc, saque.exige_termos_vigentes, comissao.split_sem_requisitos'],
    array[E'jsonb_build_array(''papel_sem_comissao'')); end if;\n',
          E'jsonb_build_array(''papel_sem_comissao'')); end if;\n'
          || E'  -- comissao.split_sem_requisitos: parceiro dispensado pelo dono dos requisitos do saque, só no split.\n'
          || E'  if coalesce((select r.valor->''usuarios'' from regra_negocio r\n'
          || E'                where r.chave = ''comissao.split_sem_requisitos'' and r.ativo), ''[]''::jsonb) ? p_user::text then\n'
          || E'    return jsonb_build_object(''apto'', true, ''faltando'', ''[]''::jsonb, ''isento'', true);\n'
          || E'  end if;\n']
  ];
  i int;
begin
  if position('comissao.split_sem_requisitos' in d) > 0 then
    raise notice 'parceiro_split_apto já tem a dispensa; nada a fazer';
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
