-- 06/12 (dono: "faça a identificação pelo conteúdo"). O classificador por conteúdo (api/_doc-tipo.js, 05/10)
-- só rodava no espelho de documentos na hora da cópia; os anexos que entram por upload, e-mail, captura por
-- navegador etc. ficavam 'outro' para sempre (15.649 com arquivo em lote ativo, em 06/12). Agora
-- /api/classificar-anexos-cron lê as 2 primeiras páginas (sem IA) e grava o que o documento É.
-- `tipo_conteudo` guarda o resultado mesmo quando `tipo` não pode mudar (índice único: 1 edital e 1 matrícula
-- por lote): a 2ª matrícula do lote fica tipo 'outro' e tipo_conteudo 'matricula', e a tela/o documental
-- usam o tipo_conteudo para rotular e priorizar.
alter table public.imovel_anexos add column if not exists tipo_conteudo text;
alter table public.imovel_anexos add column if not exists conteudo_lido_em timestamptz;
comment on column public.imovel_anexos.tipo_conteudo is
  'O que o documento é pelo CONTEÚDO (api/_doc-tipo.js): matricula | edital | laudo | indefinido | sem_texto | nao_pdf | grande';

create index if not exists imovel_anexos_conteudo_pendente on public.imovel_anexos (criado_em desc)
  where tipo = 'outro' and storage_path is not null and conteudo_lido_em is null;

-- Fila: anexos 'outro' com arquivo nosso, ainda não lidos, de lote ATIVO primeiro (o que o cliente abre hoje).
create or replace function public.anexos_para_classificar(p_limite int default 60)
returns table (id uuid, imovel_id uuid, nome text, storage_path text, tamanho_kb int)
language sql stable set search_path to 'public' as $$
  select a.id, a.imovel_id, a.nome::text, a.storage_path::text, a.tamanho_kb::int
    from imovel_anexos a join imoveis_leilao i on i.id = a.imovel_id
   where a.tipo = 'outro' and a.storage_path is not null and a.conteudo_lido_em is null and i.ativo
   order by a.criado_em desc
   limit greatest(1, least(p_limite, 500));
$$;
-- Sem SECURITY DEFINER: só o servidor (service key) chama; anon/authenticated esbarram na RLS de imovel_anexos.
