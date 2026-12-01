-- 30/11: pendencia_reagendar fazia left(detalhe || nota, 4000). Com o detalhe cheio, a NOTA NOVA era a parte cortada —
-- a chamada respondia sucesso e o registro não mudava (#371, #381 e #410 estavam no teto). Agora corta pelo COMEÇO: a nota
-- nova sempre entra inteira e o que sai é o histórico mais antigo, com marcador (o histórico completo fica no git/HANDOFF).
create or replace function public.pendencia_reagendar(p_id bigint, p_revisar_em date, p_nota text, p_status text default null::text)
 returns table(id bigint, status text, revisar_em date, detalhe text)
 language plpgsql
 set search_path to 'public'
as $function$
declare
  marcador constant text := '[…notas antigas cortadas: ver git/HANDOFF] ';
begin
  if coalesce(trim(p_nota), '') = '' then
    raise exception 'reagendar exige nota (o que foi conferido e por que ainda nao da para concluir)';
  end if;
  if p_revisar_em is null or p_revisar_em < current_date then
    raise exception 'revisar_em precisa ser hoje ou no futuro (recebido: %)', p_revisar_em;
  end if;
  if p_status is not null and p_status not in ('aberta', 'aguardando') then
    raise exception 'status de pendencia viva e aberta ou aguardando (use pendencia_fechar para fechar)';
  end if;
  return query
    update pendencias_projeto t
       set revisar_em = p_revisar_em,
           status     = coalesce(p_status, t.status),
           detalhe    = case
             when length(coalesce(t.detalhe, '') || E'\n[' || to_char(now(), 'DD/MM') || '] ' || p_nota) <= 4000
               then coalesce(t.detalhe, '') || E'\n[' || to_char(now(), 'DD/MM') || '] ' || p_nota
             else marcador || right(coalesce(t.detalhe, '') || E'\n[' || to_char(now(), 'DD/MM') || '] ' || p_nota, 4000 - length(marcador))
           end
     where t.id = p_id and t.status in ('aberta', 'aguardando')
    returning t.id, t.status, t.revisar_em, t.detalhe;
  if not found then
    raise exception 'pendencia % nao encontrada ou ja fechada', p_id;
  end if;
end $function$;
