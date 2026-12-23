-- 23/12 — DONO: rodar no SQL Editor do Supabase. Não apaga nada e não muda a tela.
-- As três funções já recusam quem não é admin (testado como visitante); isto tira também a permissão de CHAMAR, e a
-- auditoria de segurança volta a 0 atenção.
revoke execute on function public.admin_inicio() from public, anon;
revoke execute on function public.admin_inicio_lista(text) from public, anon;
revoke execute on function public.indicadores_fotografar() from public, anon, authenticated;
grant execute on function public.admin_inicio() to authenticated;
grant execute on function public.admin_inicio_lista(text) to authenticated;
grant execute on function public.indicadores_fotografar() to service_role;
select public.auditoria_seguranca();
