-- LEMBRETE DE 10 MINUTOS (28/12, dono): quem respondeu ao pedido de confirmação está com a janela de 24 h aberta e é lembrado 10 min antes,
-- em vez de 1 h antes. O servidor marca 'aguarda_10min' na passada de 1 h (esperaDezMinutos, api/_wa-agenda.js) e esta função devolve a
-- linha de novo na hora. Compatível com o código anterior, que nunca grava esse status. Só create or replace e texto da regra.
create or replace function public.agenda_lembretes_pegar(p_telefones text[] default null::text[])
 returns setof agenda_avaliacao
 language plpgsql
 set search_path to 'public'
as $function$
begin
  -- Aplica a regra de negócio agenda.lembrete_para_todos (1 hora ou 10 minutos antes; o de 24 h é pedirConfirmacoes, api/_wa-agenda.js).
  perform public.agenda_exige_servidor();
  return query
    update public.agenda_avaliacao a set lembrete_em = now(), lembrete_status = 'enviando'
     where a.estado in ('provisoria', 'confirmada')
       and ((a.lembrete_em is null
             and a.inicio > now() + interval '5 minutes' and a.inicio <= now() + interval '61 minutes'
             and a.reservado_em < a.inicio - interval '90 minutes')
         or (a.lembrete_status = 'aguarda_10min' and a.inicio > now() and a.inicio <= now() + interval '11 minutes'))
       and (p_telefones is null or public.agenda_chave_telefone(a.telefone) in (select public.agenda_chave_telefone(t) from unnest(p_telefones) t))
    returning a.*;
end $function$;

update public.regra_negocio
   set descricao = descricao || ' Dono, 28/12 (reuniões a partir de 29/12): quem respondeu e está com a janela de 24 h aberta recebe o lembrete 10 minutos antes, com o link, em vez de 1 hora antes; quem não respondeu segue no de 1 hora. A equipe é avisada 1 hora antes nos dois casos.',
       valor = valor || '{"minutos_janela_aberta": 10}'::jsonb, atualizado_em = now()
 where chave = 'agenda.lembrete_para_todos' and descricao not like '%Dono, 28/12%';
