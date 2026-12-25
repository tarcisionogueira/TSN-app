-- TESTE do custo do sistema e da campanha (25/12). Rodar no SQL Editor ou pelo conector: monta um mês de mentira
-- (jan/2031) e SEMPRE termina em erro de propósito, o que desfaz tudo. Passou = "TESTE_OK"; qualquer outra mensagem é falha.
do $$
declare v jsonb; s numeric; c numeric; t numeric; v_admin uuid; ok boolean := false; r jsonb;
begin
  insert into conciliacao_lancamento (banco, chave_origem, data, competencia, descricao, direcao, valor_bruto) values
    ('Mercado Pago', 'T1', '2031-01-10', '2031-01', 'Vercel inc.', 'saida', 200),
    ('Mercado Pago', 'T2', '2031-01-11', '2031-01', 'Facebk *recarga', 'saida', 900),
    ('Mercado Pago', 'T3', '2031-01-12', '2031-01', 'Anthropic', 'saida', 60),
    ('Mercado Pago', 'T4', '2031-01-13', '2031-01', 'Metapay*teste', 'saida', 100);
  insert into mp_pagamentos (mp_payment_id, valor, status, origem, criado_em, dados_mp) values
    ('T1', 200, 'approved', 'terceiro', '2031-01-10 12:00-03', '{"description":"Vercel inc."}'),
    ('T5', 120, 'approved', 'terceiro', '2031-01-14 12:00-03', '{"description":"Resend"}'),
    ('T6', 999, 'cancelled', 'terceiro', '2031-01-14 12:00-03', '{"description":"Resend"}');
  insert into marketing_metricas_dia (data, canal, campanha, gasto) values ('2031-01-05', 'Meta Ads', 'teste', 700), ('2031-01-06', 'Meta Ads', 'teste', 300);
  insert into uso_integracoes (provedor, operacao, dia, custo_usd_micro) values ('claude', 'teste', '2031-01-05', 10000000), ('gemini', 'teste', '2031-01-05', 5000000), ('resend', 'teste', '2031-01-05', 9000000);
  insert into geracao_custos (funcao, custo_micro, ok, criado_em) values ('teste', 4000000, true, '2031-01-05 12:00+00');
  update app_config set value = '6' where key = 'custo_dolar_brl';

  select jsonb_object_agg(i.item, i.valor), sum(i.valor) filter (where i.cenario = 'sistema'), sum(i.valor) filter (where i.cenario = 'campanha'), sum(i.valor)
    into v, s, c, t from custo_operacao_itens('2031-01-01') i;
  assert (v->>'Anúncios: Meta Ads')::numeric = 1000, 'Meta: recarga somada ao consumo: ' || v::text;
  assert (v->>'IA: relatórios e leitura de documentos')::numeric = 24, 'dólar ou relatórios: ' || v::text;
  assert (v->>'IA: WhatsApp, e-mails e automações')::numeric = 66, 'IA contada em dobro: ' || v::text;
  assert (v->>'Vercel (hospedagem)')::numeric = 200, 'mesmo pagamento contado duas vezes, ou cadastro venceu a cobrança: ' || v::text;
  assert (v->>'Resend (e-mails)')::numeric = 120, 'pagamento cancelado contou: ' || v::text;
  assert (v->>'Assinatura do Claude')::numeric = 550, 'recarga da Anthropic confundida com a assinatura: ' || v::text;
  assert (v->>'WhatsApp: atendimento')::numeric = 100 and not v ? 'WhatsApp: disparos', 'sem lote no mês, a tarifa é do sistema: ' || v::text;
  assert s + c = t, 'sistema + campanha <> total';
  select jsonb_object_agg(i.chave, i.valor) into r from indicadores_calcular('2031-01-01') i where i.chave like 'custo_%';
  assert (r->>'custo_sistema')::numeric = s and (r->>'custo_campanha')::numeric = c, 'o quadro não bate com a lista: ' || r::text;

  -- quem não é admin não lê
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000001","role":"authenticated"}', true);
  begin perform admin_inicio_lista('custo_sistema'); exception when insufficient_privilege then ok := true; end;
  assert ok, 'não admin conseguiu ler a lista';
  execute 'set local role authenticated';
  assert (select count(*) from custo_recorrente) = 0, 'não admin conseguiu ler custo_recorrente';
  execute 'reset role';
  -- e o admin lê
  select id into v_admin from perfis where role = 'admin' limit 1;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_admin, 'role', 'authenticated')::text, true);
  assert (admin_inicio_lista('custo_sistema')->>'total')::int > 0, 'lista do admin veio vazia';
  raise exception 'TESTE_OK';
end $$;
