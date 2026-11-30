-- #526 (30/11): linha VAZIA de matrícula/edital ocupa a vaga única do lote.
--
-- Origem (não é defeito de criação): o limpar-documentos-cron apaga o arquivo de leilão encerrado e, por desenho,
-- MANTÉM a linha sem storage_path/url "para auditoria". O índice único uniq_imovel_anexos_imovel_tipo_doc
-- (imovel_id, tipo) para edital/matricula/carta_arrematacao/matricula_registrada não olha o arquivo — então,
-- quando o lote volta a leilão ou vira caso e chega o documento de verdade:
--   * o insert falha (409), ou
--   * o arquivar-docs-conhecidos rebaixa o documento real para 'outro' (decidido antes do upload),
-- e quem procura "a matrícula do lote" acha a linha vazia (caso do Marcos, 26/11: o documental saiu sem matrícula).
-- Medido em 30/11: 12.752 matrículas e 9.306 editais nesse estado (sem arquivo, sem url, sem origem).
--
-- Conserto sem apagar nada: antes de inserir um documento desses tipos, a linha VAZIA do mesmo (lote, tipo) é
-- renomeada para '<tipo>_expirado' — sai da vaga única, o registro de auditoria fica. Linha com origem_url NÃO é
-- vazia (é o "anexo que mora no leiloeiro", aberto pelo doc-url) e não é tocada.
create or replace function public.trg_anexo_libera_vaga_vazia() returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.tipo in ('edital', 'matricula', 'carta_arrematacao', 'matricula_registrada') then
    update public.imovel_anexos a
       set tipo = left(a.tipo || '_expirado', 50)
     where a.imovel_id = new.imovel_id
       and a.tipo = new.tipo
       and a.storage_path is null
       and coalesce(a.url, '') = ''
       and coalesce(a.origem_url, '') = '';
  end if;
  return new;
end $$;

drop trigger if exists a_anexo_libera_vaga_vazia on public.imovel_anexos;
create trigger a_anexo_libera_vaga_vazia
  before insert on public.imovel_anexos
  for each row execute function public.trg_anexo_libera_vaga_vazia();

comment on function public.trg_anexo_libera_vaga_vazia() is
  '#526: antes de inserir edital/matrícula/carta/matrícula registrada, renomeia para <tipo>_expirado a linha vazia (sem arquivo, url ou origem) que ocupava a vaga única do lote. Não apaga nada.';
