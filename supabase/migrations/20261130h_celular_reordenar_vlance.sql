-- 30/11: as tarefas 19 (deps-python) e 20 (coleta-seco VLANCE) foram pedidas antes de o celular puxar o código
-- que conhece 'deps-python' — seriam recusadas. Saem da fila; são repostas depois do 'atualizar'.
update public.celular_tarefas set status = 'recusada', saida = 'cancelada pela sessão: pedida antes do atualizar (reposta depois)', concluido_em = now()
 where id in (19, 20) and status = 'pendente';
insert into public.celular_tarefas (comando, args, pedido_por) values ('atualizar', '{}', 'sessao_claude:vlance');
