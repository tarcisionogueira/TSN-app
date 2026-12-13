-- CANAL PRÓPRIO (13/12, dono): a venda que chega pelo Google Shopping é estruturação própria do BidPro e não
-- é vinculada a parceiro nenhum. A LP recebe `?canal=google_shopping` do anúncio e manda `{"canal": ...}` em
-- p_extras; comprar_produto_iniciar então ignora o código de indicação E o vínculo gravado (indicado_por).
-- A lista de canais é dado (regra_negocio), não código: canal novo = editar o `valor`.
-- Não mexe na coprodução (comissao.coproducao), que é contrato por produto e segue valendo para toda venda.

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values (
  'comissao.canal_proprio',
  jsonb_build_object('canais', jsonb_build_array('google_shopping')),
  'Compra iniciada por um canal próprio do BidPro (hoje: Google Shopping) não é atribuída a parceiro: ignora o ?ref e o vínculo indicado_por.',
  array['comprar_produto_iniciar'],
  true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

-- Edita o corpo vigente por substituição exata (falha alto se o trecho não existir, em vez de aplicar pela metade).
do $mig$
declare
  d text := pg_get_functiondef('public.comprar_produto_iniciar(uuid,text,uuid,text,jsonb)'::regprocedure);
  trocas text[][] := array[
    array['comissao.atribuicao_produto, produto.oferta_campanha',
          'comissao.atribuicao_produto, produto.oferta_campanha, comissao.canal_proprio'],
    array['v_cod text; v_camp numeric;',
          'v_cod text; v_camp numeric; v_canal_proprio boolean := false;'],
    array['  if coalesce(p_ref,'''') <> '''' then',
          E'  -- comissao.canal_proprio: venda de canal próprio do BidPro não tem parceiro (nem pelo vínculo gravado).\n'
          || E'  if jsonb_typeof(coalesce(p_extras,''[]''::jsonb)) = ''array'' then\n'
          || E'    select true into v_canal_proprio\n'
          || E'      from jsonb_array_elements(p_extras) e\n'
          || E'     where jsonb_typeof(e) = ''object''\n'
          || E'       and lower(btrim(e->>''canal'')) in (select jsonb_array_elements_text(r.valor->''canais'')\n'
          || E'                                            from regra_negocio r where r.chave = ''comissao.canal_proprio'' and r.ativo)\n'
          || E'     limit 1;\n'
          || E'    v_canal_proprio := coalesce(v_canal_proprio, false);\n'
          || E'  end if;\n'
          || '  if not v_canal_proprio and coalesce(p_ref,'''') <> '''' then'],
    array['  if v_ref_cod is null then',
          '  if v_ref_cod is null and not v_canal_proprio then']
  ];
  i int;
begin
  if position('v_canal_proprio' in d) > 0 then
    raise notice 'comprar_produto_iniciar já tem canal próprio; nada a fazer';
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
