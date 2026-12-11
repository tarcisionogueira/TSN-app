-- CAIXA DE COMUNICAÇÃO (11/12, dono): "todos os e-mails de comunicação estão saindo pela minha caixa de saída".
-- A campanha PPA7D saiu de tarcisio@ e o espelho do resend-webhook copiou cada envio para os Enviados pessoais dele.
-- Daqui em diante a campanha sai de comunicacao@bidprobrasil.com.br (api/_email.js, REMETENTE_COMUNICACAO).
-- Os convites já enviados saem dos Enviados pessoais e passam para a caixa de comunicação (compartilhada, dono nulo).
-- Nada é apagado: só muda a caixa onde o registro aparece. O envio real (Resend) foi de tarcisio@ e isso não muda.
update public.email_caixa
   set caixa = 'comunicacao@bidprobrasil.com.br', dono = null
 where direcao = 'saida' and pasta = 'enviados' and caixa = 'tarcisio@bidprobrasil.com.br'
   and assunto ilike '%terça às 20h vou mostrar como ficar pronto para arrematar em 7 dias%';
