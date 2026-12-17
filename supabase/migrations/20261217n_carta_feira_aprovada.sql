-- 17/12 — Carta de arrematação de Feira de Santana (caso d86f357b) recebida do jurídico por e-mail em 26/11,
-- lida pela IA como carta_arrematacao, mas sem aprovação da equipe: caso_documentos_distribuir só leva ao lote o
-- que foi aprovado, então a aba Registro acusava "falta a CARTA". O dono pediu a conferência e o conteúdo bate
-- (tribunal, arrematante, lote e matrícula conferidos). Aprova esta linha e distribui agora
-- (a mesma chamada que o caso-documentos-cron faz de hora em hora).
update public.caso_documentos
   set aprovado_em = now()
 where id = '893b3971-fca5-49dd-9453-2afa3e2fbdf6'
   and tipo = 'carta_arrematacao'
   and aprovado_em is null;

select * from public.caso_documentos_distribuir(300);
