-- INSCRITO NA PALESTRA PELO WHATSAPP (13/12, dono: "o certo é fazer os dois ... e sempre direcionar ao Romualdo").
-- Quem se inscreve pela IA do WhatsApp (ou pela fila de inscrição) nasce em homio_leads SEM contato na Homio, e o
-- aviso à Homio voltava 400 invalid_event_or_contact: a pessoa ficava fora do funil do Romualdo e sem o link da sala.
-- Agora o homio-reenvio-cron (a) cria o contato na Homio pela API (upsert por e-mail/telefone) e destrava o aviso,
-- e (b) manda por e-mail a confirmação e o lembrete do dia, com o grupo onde o link da sala é enviado.
alter table public.homio_leads
  add column if not exists palestra_confirmacao_em timestamptz,
  add column if not exists palestra_lembrete_em timestamptz,
  add column if not exists homio_contato_erro text;

comment on column public.homio_leads.palestra_confirmacao_em is 'E-mail de confirmação da palestra enviado a quem se inscreveu fora da Homio (WhatsApp/fila).';
comment on column public.homio_leads.palestra_lembrete_em is 'E-mail de lembrete do dia da palestra enviado a quem se inscreveu fora da Homio.';
comment on column public.homio_leads.homio_contato_erro is 'Último motivo de falha ao criar o contato na Homio pela API (escopo do token, por exemplo).';
