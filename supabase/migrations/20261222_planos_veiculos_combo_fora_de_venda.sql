-- Plano único (22/12): tira de venda o Leilão de Veículos e o Combo. Reversível: ativo = true.
update public.planos_config set ativo = false, atualizado_em = now() where plano_key in ('veiculos','combo');
