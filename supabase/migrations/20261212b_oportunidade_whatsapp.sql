-- Fase 1 do "BidPro assessor pelo WhatsApp" (12/12, dono): a indicação de imóvel vai ao cliente no WhatsApp com os
-- botões Aprovar/Recusar, e a resposta do botão registra a decisão como na tela inicial.
-- O botão chega como texto; para saber A QUAL indicação ele responde, o webhook guarda o id da mensagem citada
-- (context.id da Meta) e a indicação guarda o id do modelo que saiu.
alter table public.wa_mensagens add column if not exists contexto_wamid text;
create index if not exists wa_mensagens_contexto_wamid_idx on public.wa_mensagens (contexto_wamid) where contexto_wamid is not null;

alter table public.oportunidades_selecionadas
  add column if not exists aviso_wa_wamid text,
  add column if not exists aviso_wa_status text,
  add column if not exists aviso_wa_motivo text,
  add column if not exists aviso_wa_em timestamptz,
  add column if not exists decisao_canal text;
create index if not exists oportunidades_selecionadas_aviso_wa_idx on public.oportunidades_selecionadas (aviso_wa_wamid) where aviso_wa_wamid is not null;
comment on column public.oportunidades_selecionadas.decisao_canal is 'app | whatsapp: onde o cliente aprovou ou recusou';
