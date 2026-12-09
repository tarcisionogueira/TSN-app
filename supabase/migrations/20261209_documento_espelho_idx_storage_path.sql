-- 09/12 — documento_espelho não tinha índice em storage_path (233 mil linhas).
-- Quem procura por caminho lia a tabela inteira: a anti-junção da anexos_expirados (limpeza
-- noturna), o UPDATE ... where storage_path = $1 da publicação do espelho (~39 mil chamadas,
-- 84 ms de média) e o reaponte/purgado da faxina do espelho (api/_limpeza-espelho.js).
-- Parcial: linha sem arquivo não é procurada por caminho.
create index if not exists idx_doc_espelho_storage_path
  on public.documento_espelho (storage_path)
  where storage_path is not null;
