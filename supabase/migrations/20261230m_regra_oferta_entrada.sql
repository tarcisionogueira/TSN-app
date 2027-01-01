insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('plano.oferta_entrada', '{"preco":1,"meses":1,"limite_por_tipo":3,"dias_para_aderir":7}'::jsonb,
 'Investidor Pro por R$ 1 no primeiro mês e valor normal a partir do segundo (dono, 30/12): só para quem nunca assinou, uma vez por CPF, no cartão (Mercado Pago), até 3 análises de cada tipo no primeiro mês. Nasce desligada; abre com oferta_entrada_abrir(dias) e fecha sozinha.',
 array['promo_plano_preco','limite_ia_efetivo','oferta_entrada_abrir'], true)
on conflict (chave) do nothing;
