-- 17/12 (#662): wa_acervo_resumo_v2 roda em 0,1–0,8 s com o cache quente, mas estourou os 6 s em 4 chamadas de 16–17/12
-- (as duas de 14:13 eram a 1ª tentativa e a repetição do mesmo cliente: a IA ficou sem resumo do acervo). Com o cache
-- frio (shared_buffers de 256 MB para um banco de 2 GB — subir a instância é decisão do dono) 6 s é curto; 10 s cabe no
-- tempo da função do WhatsApp e evita a resposta sem dados.
alter function public.wa_acervo_resumo_v2(text, text, text[], numeric, numeric, text[], boolean, text) set statement_timeout = '10s';
