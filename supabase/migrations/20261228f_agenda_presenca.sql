-- 28/12 (dono): lembrete de 24 h para todos, "Confirmou / Sem resposta" na tela e aviso à equipe 3 h antes de quem não respondeu.
-- presenca_em = quando a PESSOA confirmou a presença (confirmada_em é só o estado da reserva, que já nasce confirmada).
alter table public.agenda_avaliacao
  add column if not exists presenca_em timestamptz,
  add column if not exists confirmar_enviado_em timestamptz,
  add column if not exists sem_resposta_aviso_em timestamptz;

-- O horário que troca de dono recomeça do zero: a marca "enviado" da pessoa anterior deixava a nova sem o pedido de 24 h.
create or replace function public.agenda_zerar_confirmacao()
returns trigger language plpgsql set search_path to 'public' as $function$
begin
  if new.reservado_em is distinct from old.reservado_em then
    new.confirmar_status := null; new.confirmar_enviado_em := null; new.presenca_em := null; new.sem_resposta_aviso_em := null;
  end if;
  return new;
end $function$;
create or replace trigger agenda_zerar_confirmacao before update of reservado_em on public.agenda_avaliacao
  for each row execute function public.agenda_zerar_confirmacao();

-- Com telefone = a própria pessoa disse sim (o painel chama sem telefone e não conta como presença).
create or replace function public.agenda_confirmar(p_id bigint, p_telefone text default null)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare v public.agenda_avaliacao%rowtype; v_era boolean;
begin
  perform public.agenda_exige_servidor();
  select * into v from public.agenda_avaliacao where id = p_id for update;
  if v.id is null or v.reservado_em is null or v.inicio <= now()
     or (p_telefone is not null and public.agenda_chave_telefone(v.telefone) is distinct from public.agenda_chave_telefone(p_telefone)) then
    return jsonb_build_object('ok', false, 'motivo', 'sem_reserva');
  end if;
  v_era := v.estado = 'confirmada';
  if v_era and p_telefone is null then return jsonb_build_object('ok', true, 'ja_era', true, 'reserva', to_jsonb(v)); end if;
  update public.agenda_avaliacao
     set estado = 'confirmada', confirmada_em = case when v_era then confirmada_em else now() end, expira_em = null,
         presenca_em = case when p_telefone is not null then now() else presenca_em end
   where id = p_id returning * into v;
  return jsonb_build_object('ok', true, 'reserva', to_jsonb(v)) || case when v_era then '{"ja_era":true}'::jsonb else '{}'::jsonb end;
end $function$;

insert into public.regra_negocio (chave, valor, descricao, ativo, aplicada_por)
values ('agenda.confirmacao_presenca', '{"horas":24,"aviso_sem_resposta_horas":3}'::jsonb,
  'Dono, 28/12: o pedido de confirmação sai 24 h antes também para quem conversou há pouco (conversa aberta = mensagem comum, sem custo de modelo; fechada = modelo reuniao_confirma). Quem confirma sem e-mail cadastrado recebe o pedido do e-mail. Quem não confirmou até 3 h antes vira aviso à equipe (a partir das 8h), e a tela da Agenda mostra Confirmou ou Sem resposta. Equipe conduzindo a conversa: o pedido espera, e o aviso de 3 h conta isso.',
  true, array['agenda_confirmar'])
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao, ativo = true, aplicada_por = excluded.aplicada_por;
