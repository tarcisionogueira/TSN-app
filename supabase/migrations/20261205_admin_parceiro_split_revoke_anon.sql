-- Aplicado pelo dono no SQL Editor em 05/12 (REVOKE é dele). As funções já barravam não-admin
-- por is_admin(); isto tira a execução de quem nem está logado.
revoke execute on function public.admin_parceiro_split_listar(), public.admin_parceiro_split_salvar(text,text,boolean,text) from anon, public;
