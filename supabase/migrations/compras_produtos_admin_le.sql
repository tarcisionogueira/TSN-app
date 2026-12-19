-- 19/12 (#659): compras_produtos só tinha a política do próprio comprador; o admin lendo pelo navegador
-- (Admin › auditoria do usuário › "Compras de Produtos") recebia lista vazia SEM erro (forma nº 3).
drop policy if exists compras_produtos_admin_le on public.compras_produtos;
create policy compras_produtos_admin_le on public.compras_produtos for select to authenticated using (public.is_admin());
