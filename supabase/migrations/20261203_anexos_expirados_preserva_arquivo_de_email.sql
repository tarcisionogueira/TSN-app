-- 03/12 — A RETENÇÃO DE DOCUMENTOS DE LOTE APAGAVA O PARECER DO ADVOGADO.
-- O rotear-anexos-cron registra o anexo de um e-mail (parecer do escritório, documento enviado
-- pelo leiloeiro) em imovel_anexos APONTANDO PARA O MESMO ARQUIVO do arquivo de e-mail
-- (`email/<email_caixa.id>/...`). Quando o lote está encerrado/inativo, esta função o elegia e o
-- limpar-documentos-cron apagava o objeto: o e-mail ficava com `arquivo` preenchido e o arquivo
-- não existia mais ("anexo arquivado não assinou: 400" na caixa). Perdidos assim: 3 pareceres do
-- escritório (Santana de Parnaíba, 2 de Porto Alegre); outros 3 estavam na fila.
-- Quem é DONO do arquivo `email/...` é a retenção da caixa de e-mail (email_expurgo_log), nunca a
-- retenção do lote. Aqui só sai da conta o que mora em `email/`; o resto da regra fica igual.
CREATE OR REPLACE FUNCTION public.anexos_expirados(p_limite integer DEFAULT 100)
 RETURNS TABLE(id uuid, storage_path text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '60s'
AS $function$
  -- aplica a regra de negocio: acervo.leilao_encerrado (praca mais futura, nao a 1a)
  select a.id, a.storage_path
  from public.imovel_anexos a
  where a.storage_path is not null
    and a.storage_path not like 'email/%'
    and a.arrematado = false
    and not exists (
      select 1 from public.imovel_anexos b join public.imoveis_leilao ib on ib.id = b.imovel_id
       where b.storage_path = a.storage_path and b.id <> a.id and coalesce(ib.ativo, false)
    )
    and not exists (
      select 1 from public.documento_espelho e join public.imoveis_leilao ie on ie.id = e.imovel_id
       where e.storage_path = a.storage_path and e.status = 'copiado' and e.imovel_id <> a.imovel_id and coalesce(ie.ativo, false)
    )
    and not (
          exists (select 1 from public.analises_mercado    m where m.imovel_id::text = a.imovel_id::text)
      and exists (select 1 from public.analises_documental d where d.imovel_id::text = a.imovel_id::text)
      and exists (select 1 from public.analises_laudo      l where l.imovel_id::text = a.imovel_id::text)
    )
    and case
      when exists (select 1 from public.imoveis_leilao i where i.id = a.imovel_id) then
        case
          when exists (select 1 from public.imoveis_leilao i where i.id = a.imovel_id and i.modalidade = 'venda_direta')
            then exists (select 1 from public.imoveis_leilao i where i.id = a.imovel_id and coalesce(i.ativo, true) = false)
          when exists (select 1 from public.imoveis_leilao i where i.id = a.imovel_id and i.resultado_leilao in ('sem_lance','indeterminado'))
            then exists (
              select 1 from public.imoveis_leilao i
              where i.id = a.imovel_id
                and public.leilao_encerrado(i.modalidade, i.data_leilao, i.data_leilao_2, current_date - 15)
            )
          else exists (
            select 1 from public.imoveis_leilao i
            where i.id = a.imovel_id
              and (
                public.leilao_encerrado(i.modalidade, i.data_leilao, i.data_leilao_2, current_date - 1)
                or coalesce(i.ativo, true) = false
              )
          )
        end
      else a.criado_em::date <= (current_date - 5)
    end
  limit greatest(1, least(coalesce(p_limite, 100), 500))
$function$;
