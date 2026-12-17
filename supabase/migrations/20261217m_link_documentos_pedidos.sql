-- 17/12 (dono): o link de documentos passa a dizer AO CLIENTE o que falta, em vez de oferecer todos os tipos.
-- `pedidos` = tipos de usuario_docs que a equipe pediu (a conferência do registro calcula); `observacao` = o detalhe
-- que o tipo sozinho não diz (ex.: "certidão de CASAMENTO, com o regime de bens"). Vazio = link genérico, como antes.
alter table public.link_documentos add column if not exists pedidos text[];
alter table public.link_documentos add column if not exists observacao text;
