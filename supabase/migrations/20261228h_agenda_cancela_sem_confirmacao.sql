-- 28/12 (dono): sem confirmação até as 20h da véspera, a reunião é cancelada e o horário volta a ficar livre. Só para quem foi avisado do prazo.
alter table public.agenda_avaliacao add column if not exists confirmar_prazo_em timestamptz;
comment on column public.agenda_avaliacao.confirmar_prazo_em is 'Prazo avisado à pessoa para confirmar (20h da véspera). Nulo = não foi avisada, não cancela. Gravado por pedirConfirmacoes (api/_wa-agenda.js).';

create or replace function public.agenda_zerar_confirmacao()
 returns trigger language plpgsql set search_path to 'public' as $function$
begin
  if new.reservado_em is distinct from old.reservado_em then
    new.confirmar_status := null; new.confirmar_enviado_em := null; new.presenca_em := null; new.sem_resposta_aviso_em := null; new.falta_em := null;
    new.confirmar_prazo_em := null;
  end if;
  return new;
end $function$;

-- Confere tudo com a linha travada: um "Confirmo" no mesmo instante vence o cancelamento.
create or replace function public.agenda_cancelar_sem_confirmacao(p_id bigint)
 returns jsonb language plpgsql set search_path to 'public' as $function$
declare v public.agenda_avaliacao%rowtype;
begin
  -- regra_negocio: agenda.cancela_sem_confirmacao
  perform public.agenda_exige_servidor();
  select * into v from public.agenda_avaliacao where id = p_id for update;
  if v.id is null or v.reservado_em is null or v.inicio <= now() or v.confirmar_status is distinct from 'enviado'
     or v.confirmar_prazo_em is null or v.confirmar_prazo_em > now() or v.presenca_em >= v.confirmar_enviado_em then
    return jsonb_build_object('ok', false);
  end if;
  perform public.agenda_soltar(p_id, 'expirada', 'não confirmou até as 20h da véspera');
  return jsonb_build_object('ok', true, 'reserva', to_jsonb(v));
end $function$;

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('agenda.cancela_sem_confirmacao', '{"prazo":"20:00 da véspera","desde":"2026-12-28T18:00:00Z"}'::jsonb,
  'Dono, 28/12: ao agendar, a pessoa é avisada de que recebe um lembrete um dia antes e de que, sem confirmar, a reunião é cancelada. Sem confirmação até as 20h da véspera, cancela, libera o horário, tira da agenda do Google e avisa a pessoa e a equipe. Não cancela: quem não foi avisado do prazo, quem não recebeu o pedido, quem marcou com menos de 24 h e quem escreveu algo depois do pedido (a equipe decide).',
  array['agenda_cancelar_sem_confirmacao'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, aplicada_por = excluded.aplicada_por, ativo = true;
