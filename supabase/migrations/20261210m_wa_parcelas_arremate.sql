-- WHATSAPP DO ARREMATE PARCELADO (10/12, dono): para o assessorado com arremate JUDICIAL PARCELADO que ainda
-- está conosco (sem posse E registro concluídos), o WhatsApp oferece a guia da parcela, dá acesso aos documentos
-- e cobra o comprovante até o vencimento (recomendação: pagar no mínimo 1 dia antes; parcela a cada 30 dias do
-- leilão — src/utils/parcelamentoArremate.js). Depois de posse + registro, a guia é do cliente.
alter table public.casos add column if not exists registro_em timestamptz;
comment on column public.casos.registro_em is 'Registro da carta de arrematação concluído. Com posse_em e registro_em, o arremate sai da régua de parcelas do WhatsApp (10/12).';

-- Mídia recebida no WhatsApp oficial (comprovante, foto): o webhook guarda o id da Meta; o cron baixa e arquiva
-- como comprovante_parcela do arremate, que o parcelas-documentos-cron lê e liga à parcela.
alter table public.wa_mensagens add column if not exists midia jsonb;
alter table public.wa_mensagens add column if not exists midia_arquivado_em timestamptz;
alter table public.wa_mensagens add column if not exists midia_destino text;
create index if not exists wa_mensagens_midia_pendente on public.wa_mensagens (criado_em)
  where midia is not null and midia_arquivado_em is null;
