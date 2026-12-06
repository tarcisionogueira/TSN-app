-- 06/12: auditoria_seguranca() acusou (atencao, rpc_definer_anon) 5 funcoes SECURITY DEFINER de 04-05/12
-- executaveis por anonimo (o EXECUTE padrao vai para PUBLIC). As que mexem em dado ja recusavam quem nao e o
-- servidor; mesmo assim o anonimo nao precisa de nenhuma. Aplicada pelo dono no SQL Editor em 06/12;
-- este arquivo e o registro (regra 7b: mudou no banco, migracao no repo).
revoke execute on function public.asaas_split_info(), public.compra_registrar_liquido(uuid,numeric,text,int),
  public.leiloeiro_monitorado_ler(), public.leiloeiro_monitorado_pedir(int),
  public.liquido_padrao_asaas(numeric,text,int) from public, anon;
grant execute on function public.asaas_split_info(), public.compra_registrar_liquido(uuid,numeric,text,int),
  public.leiloeiro_monitorado_ler(), public.leiloeiro_monitorado_pedir(int),
  public.liquido_padrao_asaas(numeric,text,int) to authenticated, service_role;
