-- "Documentos chegaram" também quando um anexo é RECLASSIFICADO (05/12, dono).
--
-- Por quê: zz_b_anexo_documentos_aguardando só dispara em AFTER INSERT. Em 05/12 a matrícula da Müller ('..._Mat.pdf')
-- já estava no lote como 'outro' e foi corrigida por UPDATE (migração 20261205b) — o gatilho não rodou, a espera da Onx
-- ficou sem pronto_em e o aviso "relatório pronto" nunca sairia (o relatório documental, com a matrícula, saiu às 12:34
-- pelo pedido 5). O mesmo buraco pegaria a reclassificação em lote da pendência #577 (131 anexos 'outro' com "Mat").
-- Gatilho NOVO só para UPDATE do tipo (sem DROP do antigo); a função é a mesma e já filtra os tipos que contam.
create or replace trigger zz_b_anexo_documentos_aguardando_reclass
  after update of tipo on public.imovel_anexos
  for each row when (old.tipo is distinct from new.tipo)
  execute function public.trg_anexo_documentos_aguardando();

-- Dado: a espera da Onx (lote 7a2671c6) marcada pronta na hora em que a matrícula passou a valer (pedido 5 criado às
-- 12:25:43). Com o relatório das 12:34 completo (sem precisaDocumentos), o avisar-documentos-cron envia "relatório
-- pronto" no próximo ciclo, sem gerar de novo. Só esta linha, e só se ainda estiver pendente.
update public.documentos_aguardando
   set pronto_em = timestamptz '2026-12-05 12:25:43+00'
 where imovel_id = '7a2671c6-30c3-430e-b498-8302139e8ea6'
   and user_id = 'afe3e77d-a2e6-46ef-b697-cc2c93f176c8'
   and pronto_em is null;
