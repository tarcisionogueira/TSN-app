-- Fase 5 do assessor pelo WhatsApp (12/12, dono): "a habilitação dele no leiloeiro e a arrematação posteriormente, e na
-- sequência o registro". A equipe marca a ETAPA da aquisição na oportunidade aprovada; o cliente PERGUNTA na conversa e
-- recebe a etapa, o que falta dele (documentos) e o registro. Documento mandado na conversa durante
-- `habilitacao_documentos` vai para usuario_docs (pessoais/<cliente>/…) como pessoal_outro, para a equipe classificar.
alter table public.oportunidades_selecionadas
  add column if not exists etapa_aquisicao text check (etapa_aquisicao in
    ('habilitacao_documentos', 'habilitacao_enviada', 'habilitado', 'habilitacao_recusada', 'lance_dado', 'arrematado', 'nao_arrematado')),
  add column if not exists etapa_em timestamptz,
  add column if not exists etapa_por uuid,
  add column if not exists etapa_nota text,
  add column if not exists etapa_historico jsonb not null default '[]'::jsonb,
  add column if not exists valor_arrematado numeric;
comment on column public.oportunidades_selecionadas.etapa_nota is 'o que o CLIENTE lê no WhatsApp junto da etapa (ex.: leiloeiro, motivo da recusa). Não escreva nota interna aqui';
create index if not exists oportunidades_etapa_docs_idx on public.oportunidades_selecionadas (cliente_id) where etapa_aquisicao = 'habilitacao_documentos';
