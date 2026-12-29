-- Só marca, no corpo, a regra que a função aplica: auditoria_regras_negocio() acusava "regra sem função" (pendência 869). Comportamento igual.
create or replace function public.agenda_confirmar(p_id bigint, p_telefone text default null::text)
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $function$
-- Aplica regra_negocio['agenda.confirmacao_presenca']: presenca_em é a resposta da PESSOA, não o estado da reserva.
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
