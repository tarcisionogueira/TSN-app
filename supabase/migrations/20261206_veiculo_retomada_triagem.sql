-- 06/12 (dono): "quais critérios poderia um carro com o executado ser viável arrematar? se identificarmos isso e a IA
-- triar esses carros, podemos incluir um filtro específico para esses carros e trazê-los também e descrever a situação no
-- relatório." Passo 1: a TRIAGEM. A IA (Gemini, api/triagem-retomada-cron.js) só EXTRAI fatos do texto do lote e do
-- edital, cada um com o trecho que o prova; a nota A/B/C sai de uma régua fixa no código (api/_triagem-retomada.js).
-- Tabela interna (só o servidor lê/escreve): nada daqui aparece ao cliente até existir o filtro e a seção do relatório.
create table if not exists public.veiculo_retomada_triagem (
  veiculo_id   uuid primary key references public.veiculos_leilao(id) on delete cascade,
  nota         text check (nota in ('A', 'B', 'C')),          -- nula = a triagem falhou (ver erro); tenta de novo depois
  motivos      text[] not null default '{}',                  -- por que a régua deu essa nota
  fatos        jsonb,                                         -- o que a IA extraiu, já validado contra o texto
  situacao     text,                                          -- 2–3 frases para o cliente (vai para o relatório)
  fonte_texto  text,                                          -- 'edital' | 'descricao'
  modelo       text,
  erro         text,
  criado_em    timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index if not exists veiculo_retomada_triagem_nota on public.veiculo_retomada_triagem (nota) where nota is not null;
alter table public.veiculo_retomada_triagem enable row level security;
