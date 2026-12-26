-- 26/12 (dono): lembrete da reunião 1 hora antes para TODOS os agendados, por modelo aprovado quando a janela de 24 h fechou.
insert into public.regra_negocio (chave, valor, descricao, ativo, aplicada_por)
values ('agenda.lembrete_para_todos', '{"modelo":"reuniao_lembrete_1h","minutos":60}'::jsonb,
  'Dono, 26/12: o lembrete da reunião sai 1 hora antes para todos os agendados, mesmo com a janela de 24 h fechada (modelo pago reuniao_lembrete_1h) ou com a equipe na conversa. Exceção a wa.sistema_so_na_janela. Só não recebe quem pediu para sair. Sem modelo aprovado, vai por e-mail.',
  true, array['agenda_lembretes_pegar'])
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, ativo = true, aplicada_por = excluded.aplicada_por;
