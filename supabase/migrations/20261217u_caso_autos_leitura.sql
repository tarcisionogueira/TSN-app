-- 17/12 — Leitura da cópia integral do processo (api/_autos-processo.js, chamada pelo caso-aprendizado-cron).
-- Uma linha por documento `autos_processo` de caso_documentos: prova do que foi lido e por que não foi.
-- status: ok · sem_texto (escaneado, não lido por custo) · grande_demais · falhou · reler (volta à fila).
create table if not exists public.caso_autos_leitura (
  caso_doc_id uuid primary key references public.caso_documentos(id) on delete cascade,
  caso_id uuid references public.casos(id) on delete set null,
  status text not null,
  motivo text,
  paginas int,
  chars int,
  partes int,
  licoes int,
  linha_tempo text,
  lido_em timestamptz not null default now()
);
alter table public.caso_autos_leitura enable row level security;  -- só o servidor (service key) lê e grava
