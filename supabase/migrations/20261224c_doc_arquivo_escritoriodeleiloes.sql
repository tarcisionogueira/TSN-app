-- 24/12 (#812) — as condições de venda do Seu Imóvel BB são PDF servido sem ".pdf" no endereço
-- (escritoriodeleiloes.com.br/leilao-anexo/id/3/documento/295 → Content-Type application/pdf): o selo do edital não acendia.
create or replace function public.doc_arquivo(url text)
 returns boolean language sql immutable set search_path to 'public'
as $function$
  select coalesce(url ~* '^https?://', false)
     and (url ~* '\.(pdf|docx?|odt|rtf)(\?|#|$)' or url ~* '/storage/v1/object/(sign|public)/'
          or url ~* '^https?://[^?#]+\?([^#]*&)?[a-z_]+=[^&#]*\.(pdf|docx?)(&|#|$)'
          or url ~* '^https?://api\.pestanaleiloes\.com\.br/sgl/v1/leiloes/\d+/(lotes/\d+/)?(edital|editallote|matricula|laudo|regulamento|anexos?|documentos?)/\d+/?(\?|#|$)'
          or url ~* '^https?://(www\.)?leje\.com\.br/docs\.php\?doc=\d+$'
          or url ~* '^https?://(www\.)?webleiloes\.com\.br/api/core/publico/documentos/\d+/?(\?|#|$)'
          or url ~* '^https?://(www\.)?escritoriodeleiloes\.com\.br/leilao-anexo/id/\d+/documento/\d+/?(\?|#|$)'
          or url ~* '^https?://cdn\.resale\.com\.br/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}(\?|#|$)');
$function$;
