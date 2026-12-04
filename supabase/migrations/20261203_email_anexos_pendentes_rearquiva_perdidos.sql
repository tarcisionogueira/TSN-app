-- 03/12 — O ARQUIVO DO ANEXO SUMIU E A LINHA CONTINUAVA DIZENDO "ARQUIVADO".
-- A retenção de documentos de lote apagou 3 pareceres do escritório que moravam em `email/...`
-- (conserto da causa: 20261203_anexos_expirados_preserva_arquivo_de_email.sql). O anexo ficou com
-- `arquivo` preenchido e o objeto inexistente, e o arquivar-anexos-email-cron só olha anexo SEM
-- `arquivo` — nunca mais tentaria. Agora a fila também devolve o anexo cujo objeto não existe no
-- bucket, já SEM `arquivo`/`arquivado_em`/`resend_anexo_id`: o cron baixa de novo do Resend (retém
-- 30 dias) e regrava o mesmo caminho. Fora da janela do Resend não há como recuperar, e a linha
-- segue fora da fila (o invariante de anexo não arquivado continua sendo o alarme).
CREATE OR REPLACE FUNCTION public.email_caixa_anexos_pendentes(p_desde timestamp with time zone, p_limite integer DEFAULT 25)
 RETURNS TABLE(id uuid, direcao text, resend_email_id text, anexos jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'storage'
AS $function$
  with base as (
    select c.id, c.direcao, c.resend_email_id, c.criado_em,
           (select jsonb_agg(
                     case when a->>'arquivo' is not null
                           and not exists (select 1 from storage.objects o
                                            where o.bucket_id = 'documentos' and o.name = a->>'arquivo')
                          then a - 'arquivo' - 'arquivado_em' - 'resend_anexo_id'
                          else a end
                     order by ord)
              from jsonb_array_elements(coalesce(c.anexos, '[]'::jsonb)) with ordinality as t(a, ord)) as anexos
      from public.email_caixa c
     where c.resend_email_id is not null
       and c.criado_em >= p_desde
       and coalesce(c.categoria, '') <> 'spam'
  )
  select b.id, b.direcao, b.resend_email_id, b.anexos
    from base b
   where exists (select 1 from jsonb_array_elements(coalesce(b.anexos, '[]'::jsonb)) a
                  where a->>'arquivo' is null and coalesce(a->>'enviado', 'true') <> 'false')
   order by b.criado_em asc
   limit greatest(1, least(p_limite, 200));
$function$;
