-- GARANTIA MÍNIMA DO ROMUALDO: SPLIT DE TUDO + O DONO PAGA SÓ A DIFERENÇA (13/12, dono): "ele só recebe a partir de
-- 5.000 por mês. Se o valor daquele mês não passou de R$ 5.000, eu pago ele 5.000 fechado e eu fico com o valor" — e,
-- em seguida: "pode fazer o split do pagamento e eu faço apenas a diferença para os 5.000". O resultado é o mesmo
-- (ele recebe o maior entre R$ 5.000 e o que gerou no mês), com menos maquinário:
--
-- 1) comissao.coproducao deixa de reter o mínimo: minimo_mensal 0 no PPA7D, a coprodução sai por split desde o
--    primeiro real (coproducao_minimo lê esse campo; nada mais muda na apuração).
-- 2) comissao.garantia_minima: R$ 5.000/mês para o Romualdo, pagos pelo dono POR FORA, só a diferença.
-- 3) garantia_minima_mes(competencia): quanto cada garantido gerou no mês (coprodução + indicação + assinatura, tudo o
--    que está em `comissoes` e não foi cancelado) e quanto o dono paga para completar.

update public.regra_negocio
   set valor = jsonb_set(valor, '{produtos}',
                 (select jsonb_agg(case when e->>'produto_id' = '76a935f1-6a1c-4d87-bc20-33b1699db330'
                                        then e || jsonb_build_object('minimo_mensal', 0, 'pagamento', 'split_asaas')
                                        else e end)
                    from jsonb_array_elements(valor->'produtos') e)),
       descricao = descricao || ' Desde 13/12 sem mínimo retido: tudo sai por split e a garantia de R$ 5.000 do coprodutor é paga pelo dono por fora (comissao.garantia_minima).',
       atualizado_em = now()
 where chave = 'comissao.coproducao';

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('comissao.garantia_minima',
  jsonb_build_object('usuarios', jsonb_build_array(jsonb_build_object(
      'user_id', '60aaf3fc-a4a1-4e42-9b73-10ae79833f18', 'minimo_mensal', 5000,
      'compoe', 'coprodução + indicação (split) + assinatura (saldo)',
      'pagamento', 'dono paga por fora só a diferença até o mínimo'))),
  'Parceiro com garantia mensal: recebe tudo por split/saldo normalmente e, se o mês fechar abaixo do mínimo, o dono paga por fora a diferença. Apuração: garantia_minima_mes(competencia).',
  array['garantia_minima_mes'],
  true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();

create or replace function public.garantia_minima_mes(p_competencia date default null)
returns table (user_id uuid, nome text, competencia date, minimo numeric, gerado numeric, diferenca_a_pagar numeric, detalhe jsonb)
language sql stable set search_path to 'public'
as $function$
  -- Regra de negócio aplicada aqui: comissao.garantia_minima
  -- invoker: quem lê é a sessão (MCP/servidor) ou o admin pela RLS de comissoes; cliente não enxerga a comissão alheia.
  with g as (
    select (e->>'user_id')::uuid uid, (e->>'minimo_mensal')::numeric minimo
      from regra_negocio r, jsonb_array_elements(r.valor->'usuarios') e
     where r.chave = 'comissao.garantia_minima' and r.ativo
  ), comp as (
    select coalesce(date_trunc('month', p_competencia)::date,
                    date_trunc('month', (now() at time zone 'America/Sao_Paulo'))::date) c
  )
  select g.uid, p.nome, comp.c, g.minimo,
         coalesce(sum(cm.valor_comissao), 0) gerado,
         greatest(0, g.minimo - coalesce(sum(cm.valor_comissao), 0)) diferenca_a_pagar,
         coalesce(jsonb_object_agg(cm.tipo || '/' || cm.origem, cm.total) filter (where cm.tipo is not null), '{}'::jsonb)
    from g cross join comp
    join perfis p on p.id = g.uid
    left join lateral (
      select c.tipo, c.origem, sum(c.valor_comissao) valor_comissao, sum(c.valor_comissao) total
        from comissoes c
       where c.beneficiario_id = g.uid and c.status <> 'cancelado'
         and c.competencia >= comp.c and c.competencia < (comp.c + interval '1 month')
       group by c.tipo, c.origem
    ) cm on true
   group by g.uid, p.nome, comp.c, g.minimo
$function$;
