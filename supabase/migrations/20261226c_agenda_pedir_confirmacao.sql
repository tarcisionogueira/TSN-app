-- Pedido de confirmação por MODELO em dia marcado (26/12, dono: mandar no domingo o modelo para a pessoa confirmar a reunião de segunda).
-- confirmar_em = quando mandar; confirmar_tel = para quem foi pedido (se o horário trocar de dono, não sai);
-- confirmar_status = null (na espera) | enviando | enviado | ja_conversando | optout | humano_conduz | sem_conversa | falhou: motivo.
alter table public.agenda_avaliacao
  add column if not exists confirmar_em timestamptz,
  add column if not exists confirmar_tel text,
  add column if not exists confirmar_status text;
