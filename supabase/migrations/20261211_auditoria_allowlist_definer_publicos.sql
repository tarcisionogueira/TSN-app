-- Postura (11/12): a auditoria_seguranca acusou 5 SECURITY DEFINER executáveis por anon. Nenhuma devolve PII:
--  * produto_oferta_campanha_preco: não precisa de definer (quem a chama — comprar_produto_iniciar e
--    produto_preco_campanha — já é definer). Vira INVOKER: anon chamando direto esbarra na RLS e recebe nulo.
--  * produto_preco_campanha: vitrine pública, irmã de produto_preco_vigente (devolve preço, só com o código certo).
--  * gateway_principal: devolve 'mp' ou 'asaas' para a tela de checkout, que existe antes do login.
--  * aulas_do_curso_admin: recusa quem não é admin (is_admin) antes de ler.
--  * pode_campanhas_wa: devolve false para quem não tem papel (mesma natureza de is_admin/is_equipe).
-- As quatro últimas entram na allowlist. O corpo da auditoria é longo: a troca é feita sobre a definição viva,
-- e falha alto se o trecho de ancoragem não existir (não grava auditoria silenciosamente sem a allowlist nova).

alter function public.produto_oferta_campanha_preco(text, text, uuid) security invoker;

do $mig$
declare v_def text; v_novo text;
begin
  v_def := pg_get_functiondef('public.auditoria_seguranca'::regproc);
  if position('''produto_preco_campanha''' in v_def) > 0 then return; end if;  -- já aplicada
  v_novo := replace(v_def, '''produto_preco_vigente'',',
    '''produto_preco_vigente'',''produto_preco_campanha'',''gateway_principal'',''aulas_do_curso_admin'',''pode_campanhas_wa'',');
  if v_novo = v_def then raise exception 'auditoria_seguranca: ancora produto_preco_vigente nao encontrada'; end if;
  execute v_novo;
end $mig$;
