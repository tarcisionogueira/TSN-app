-- Fecha o achado `rpc_definer_anon` da auditoria_seguranca (08/12): as três funções de acompanhamento
-- de aula são SECURITY DEFINER e não têm motivo para serem chamáveis por quem não está logado. Por
-- dentro elas já recusam (sem sessão / só equipe / só servidor), mas a postura do projeto é não expor.
-- REVOKE é comando do dono (CLAUDE.md): aplicar no SQL Editor ou autorizar no chat.
revoke execute on function public.aula_registrar_trechos(uuid, jsonb, numeric, boolean) from public, anon;
revoke execute on function public.curso_marcar_parados() from public, anon, authenticated;
revoke execute on function public.admin_turma_curso(uuid) from public, anon;
