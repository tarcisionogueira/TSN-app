-- 30/11 (dono): os 2 assessorados com posse de imóvel em andamento — "pelo contrato que temos
-- até concluir a posse o contrato é válido."
-- Os 3 termos de assessoria registrados pela equipe em 30/09 ganharam expira_em = 30/10 (prazo padrão
-- de link de assinatura, 30 dias). Passado o prazo, ContratoObrigatorio.jsx trava a conta inteira do
-- cliente. O prazo não vale para assessoria com posse em curso: tira-se o vencimento (o lembrete de
-- assinatura continua, dispensável, sem bloqueio). Pendência #425.
update public.contratos_pendentes
   set expira_em = null
 where id in ('e07de143-2830-41fa-bac4-bd9ab4bd3e45',   -- assessorado A, caso 41b7c517
              '481bdba8-2296-41de-9a15-d041c5504bbd',   -- assessorado A, termo sem imóvel (:2)
              '8ee9421c-ab9c-4a3f-b875-d9cdadf40f2f')   -- assessorado B, caso e678b17e
   and status = 'aguardando';

update public.contratos_link
   set expira_em = null
 where id in ('a3a02174-ccdc-4e0f-b0f9-e8f2880776ad',
              '18728ac4-46e8-481b-af20-9415a5583de5',
              '1fcdf5c4-f263-4721-bbc1-b35770db9c6f')
   and status = 'aguardando_assinatura';
