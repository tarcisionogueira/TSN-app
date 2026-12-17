-- 17/12 (dono): registro de arrematação acima de R$ 500 mil = R$ 2.000 de honorário (era 1.900).
update public.regra_negocio
   set valor = jsonb_set(valor::jsonb, '{registro_acima_faixa}', '2000'::jsonb)
 where chave = 'cartorio.honorarios';
