-- Situação da conversa de WhatsApp para a tela de Atendimento (14/12, fatia 2 — segunda versão).
-- A primeira (`wa_estado_do_chamado`, 20261214d) deixava a TELA deduzir "a IA retoma às HH:MM" pela última
-- mensagem do chamado. Medido no Felipe: a tela dizia "IA retoma a qualquer momento" e o responder tinha marcado a
-- mensagem dele como `humano respondeu` — a IA NÃO ia retomar (forma nº 10: a tela media outra coisa). Agora vem a
-- marca do PRÓPRIO responder na última mensagem recebida. Devolve jsonb para crescer sem DROP.
-- (`wa_estado_do_chamado` fica sem uso; apagar é DROP — tarefa do dono, sem pressa.)
create or replace function public.wa_situacao_do_chamado(p_chamado uuid)
returns jsonb
language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object(
           'canal', w.canal,
           'ultima_msg_deles_em', w.ultima_msg_deles_em,
           'ia_pausada_ate', w.ia_pausada_ate,
           'optout_em', w.optout_em,
           'ultima_recebida', (select jsonb_build_object('criado_em', m.criado_em, 'status', m.resposta_status, 'erro', m.resposta_erro)
                                 from wa_mensagens m
                                where m.telefone = w.telefone and m.direcao = 'recebida'
                                order by m.criado_em desc limit 1))
    from wa_conversas w
   where w.chamado_id = p_chamado
     and exists (select 1 from perfis p where p.id = auth.uid() and p.role in ('admin','analista','consultor'))
   limit 1
$$;
revoke all on function public.wa_situacao_do_chamado(uuid) from public, anon;
grant execute on function public.wa_situacao_do_chamado(uuid) to authenticated;
