-- Estado da conversa de WhatsApp para a tela de Atendimento (14/12, fatia 2 da arena).
-- A tela precisa dizer QUEM conduz (IA ou humano) e se a janela de 24 h da Meta está aberta, antes de o
-- atendente escrever. `wa_perfil_do_chamado` não traz canal nem a última mensagem da pessoa, e trocar o tipo de
-- retorno dela exigiria DROP — por isso uma função à parte, com a MESMA trava de papel.
create or replace function public.wa_estado_do_chamado(p_chamado uuid)
returns table(canal text, ultima_msg_deles_em timestamptz, ia_pausada_ate timestamptz, optout_em timestamptz)
language sql stable security definer set search_path to 'public'
as $$
  select w.canal, w.ultima_msg_deles_em, w.ia_pausada_ate, w.optout_em
    from wa_conversas w
   where w.chamado_id = p_chamado
     and exists (select 1 from perfis p where p.id = auth.uid() and p.role in ('admin','analista','consultor'))
   limit 1
$$;
revoke all on function public.wa_estado_do_chamado(uuid) from public, anon;
grant execute on function public.wa_estado_do_chamado(uuid) to authenticated;
