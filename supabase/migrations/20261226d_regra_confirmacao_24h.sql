-- 26/12 (dono, ideia da Fernanda): além do lembrete de 1 h, toda reunião recebe o pedido de confirmação 24 h antes, por modelo.
update public.regra_negocio
   set valor = valor || '{"modelo_confirmacao":"reuniao_confirma","confirmacao_horas":24}'::jsonb,
       descricao = 'Dono, 26/12: toda reunião recebe dois avisos no WhatsApp. (1) 24 horas antes, o modelo reuniao_confirma pede a confirmação a quem marcou com mais de 24 h (pedirConfirmacoes, api/_wa-agenda.js); quem está conversando espera. (2) 1 hora antes, o lembrete para todos os agendados, mesmo com a janela de 24 h fechada (modelo pago reuniao_lembrete_1h) ou com a equipe na conversa. Exceção a wa.sistema_so_na_janela. Só não recebe quem pediu para sair. Sem modelo aprovado, o lembrete vai por e-mail.'
 where chave = 'agenda.lembrete_para_todos';
