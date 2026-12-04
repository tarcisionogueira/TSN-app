-- 04/12 — Resposta feita no painel do Resend entrava em Enviados sem os anexos (o espelho do
-- api/resend-webhook.js não lia /emails/{id}/attachments). Agora o espelho lê; e o
-- arquivar-anexos-email-cron confere UMA vez cada envio dos últimos 30 dias que ficou sem anexo.
-- `anexos_conferido_em` é a marca desse "uma vez" (nulo = ainda não conferido ou leitura falhou).
alter table public.email_caixa add column if not exists anexos_conferido_em timestamptz;

-- O caso que originou (conversa "RES: Aprovação de crédito MARLON & SOLANGE", 04/12 08:17):
-- conferido ao vivo na API do Resend nesta sessão — 1 anexo, 44.547 bytes.
update public.email_caixa
   set anexos = '[{"nome":"NDA Nogueira Empreendimentos e GoldStone.docx","tamanho":44547,"content_type":"application/vnd.openxmlformats-officedocument.wordprocessingml.document"}]'::jsonb,
       anexos_conferido_em = now()
 where resend_email_id = '01a240c6-55af-746a-a90c-c84a80c43372'
   and coalesce(jsonb_array_length(anexos), 0) = 0;
