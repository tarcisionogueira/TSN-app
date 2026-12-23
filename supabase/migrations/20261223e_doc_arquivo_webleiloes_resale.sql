-- 23/12 (dono, gravando para o YouTube): o lote de Rio Claro da WebLeilões tem a matrícula publicada, mas o selo dizia
-- que não. O site passou a servir os documentos em /api/core/publico/documentos/<id> (PDF, sem extensão) e doc_arquivo()
-- só aceitava endereço com extensão. Mesma classe na Resale/CALIL (cdn.resale.com.br/<uuid>). Espelho da tela:
-- src/utils/documento.js. Conferido por download em 23/12: as duas devolvem %PDF.
create or replace function public.doc_arquivo(url text)
 returns boolean
 language sql
 immutable
 set search_path to 'public'
as $function$
  select coalesce(url ~* '^https?://', false)
     and (url ~* '\.(pdf|docx?|odt|rtf)(\?|#|$)' or url ~* '/storage/v1/object/(sign|public)/'
          or url ~* '^https?://[^?#]+\?([^#]*&)?[a-z_]+=[^&#]*\.(pdf|docx?)(&|#|$)'
          or url ~* '^https?://api\.pestanaleiloes\.com\.br/sgl/v1/leiloes/\d+/(lotes/\d+/)?(edital|editallote|matricula|laudo|regulamento|anexos?|documentos?)/\d+/?(\?|#|$)'
          or url ~* '^https?://(www\.)?leje\.com\.br/docs\.php\?doc=\d+$'
          or url ~* '^https?://(www\.)?webleiloes\.com\.br/api/core/publico/documentos/\d+/?(\?|#|$)'
          or url ~* '^https?://cdn\.resale\.com\.br/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(\?|#|$)');
$function$;

-- Recalcula o selo (gatilho trg_set_tem_edital_doc) só nos lotes ativos dessas duas origens.
update public.imoveis_leilao
   set anexos = anexos, link_matricula = link_matricula, link_edital = link_edital
 where ativo
   and (anexos::text ~* 'webleiloes\.com\.br/api/core/publico/documentos/|cdn\.resale\.com\.br/');
