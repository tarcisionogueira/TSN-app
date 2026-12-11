-- Fase 4 do assessor pelo WhatsApp (12/12, dono): "definir o preço teto, se será de acordo com o relatório ou se
-- estabeleceremos um novo teto de participação do leilão". A equipe PROPÕE o teto na oportunidade aprovada (o do
-- relatório ou outro); o cliente AUTORIZA pelo botão do WhatsApp quando pedir, ou pela plataforma. A autorização em si
-- continua sendo a linha de autorizacoes_lance (mesmo texto, mesma versão, mesmo hash) — só muda o canal.
alter table public.oportunidades_selecionadas
  add column if not exists teto_proposto numeric,
  add column if not exists teto_origem text check (teto_origem in ('relatorio', 'equipe')),
  add column if not exists teto_observacao text,
  add column if not exists teto_proposto_por uuid,
  add column if not exists teto_proposto_em timestamptz,
  add column if not exists teto_wa_wamid text,
  add column if not exists teto_wa_valor numeric,
  add column if not exists teto_wa_em timestamptz;
comment on column public.oportunidades_selecionadas.teto_wa_valor is
  'valor que estava NA mensagem com o botão Autorizo (o botão autoriza exatamente o que o cliente leu)';
create index if not exists oportunidades_teto_wa_wamid_idx on public.oportunidades_selecionadas (teto_wa_wamid) where teto_wa_wamid is not null;

alter table public.autorizacoes_lance add column if not exists canal text not null default 'app';
