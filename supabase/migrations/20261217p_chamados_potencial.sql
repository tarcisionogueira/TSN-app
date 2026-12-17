-- 17/12 — POTENCIAL na fila do Atendimento (dono: "filtrar quem tem potencial para compra e para assessoria").
-- A fila lê `chamados` no navegador; o interesse que a IA lê na conversa mora em wa_conversas (só servidor) e o
-- caminho (aprender | arrematar) em perfis.perfil_ia / wa_conversas.dossie. Esta função devolve SÓ esses dois sinais
-- para os chamados pedidos, e só para a equipe. A regra (decidida pelo dono no chat) fica na tela:
--   assessoria = interesse 'assessoria' OU caminho 'arrematar'
--   compra     = interesse em curso/e-book/plano E temperatura quente ou morno
create or replace function public.chamados_potencial(p_ids uuid[])
returns table(chamado_id uuid, interesse text, caminho text)
language sql
stable
security definer
set search_path to 'public'
as $$
  select c.id,
         w.interesse,
         coalesce(nullif(p.perfil_ia->>'caminho', ''), nullif(w.dossie->>'caminho', '')) as caminho
    from public.chamados c
    left join lateral (
      select x.interesse, x.dossie from public.wa_conversas x
       where x.chamado_id = c.id order by x.atualizado_em desc nulls last limit 1) w on true
    left join public.perfis p on p.id = c.user_id
   where c.id = any(p_ids)
     and (public.is_admin() or public.is_equipe());
$$;

revoke execute on function public.chamados_potencial(uuid[]) from public, anon;
grant execute on function public.chamados_potencial(uuid[]) to authenticated;
