-- 22/12 (dono: "sempre que qualquer pessoa gerar uma matrícula, um registro, mantenha atualizado na pasta do imóvel"):
-- os PDFs que o acompanhamento do e-Protocolo (GetPedidoAC_v4) devolver entram em imovel_anexos; esta coluna guarda o
-- que já foi arquivado de cada protocolo (dedup entre as consultas de 6 em 6 h). Ver arquivarDocsRegistro em
-- api/_onr-matricula-auto.js.
alter table public.onr_protocolos add column if not exists docs_arquivados jsonb not null default '[]'::jsonb;
