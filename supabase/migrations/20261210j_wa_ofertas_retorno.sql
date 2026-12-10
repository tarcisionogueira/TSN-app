-- SDR/closer no WhatsApp (10/12, dono): a IA registra cada OFERTA que faz (marcador [[OFERTA: …]]) e,
-- se a pessoa não responder, RETORNA uma vez dentro da janela de 24 h perguntando o que achou.
-- `ofertas` = histórico [{produto, em}] (é o que diz à IA em que degrau da escada ela está e o que já
-- foi recusado); `oferta_em` = a última; `retorno_em` = o retorno desta oferta já saiu (nova oferta zera).
alter table public.wa_conversas
  add column if not exists ofertas jsonb not null default '[]'::jsonb,
  add column if not exists oferta_em timestamptz,
  add column if not exists retorno_em timestamptz;
create index if not exists wa_conversas_retorno_pendente on public.wa_conversas (oferta_em) where retorno_em is null and oferta_em is not null;
