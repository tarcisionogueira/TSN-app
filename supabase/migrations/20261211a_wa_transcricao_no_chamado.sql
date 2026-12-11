-- 11/12 (teste real do dono): duas lacunas do WhatsApp no painel de Atendimento.
-- (1) O espelho da mensagem no chamado é copiado no INSERT, quando o áudio ainda é só "[áudio]". A transcrição
--     chega depois (UPDATE em wa_mensagens) e o painel continuava mostrando "[áudio]". Agora o texto novo de
--     mensagem da pessoa é repassado para a cópia do chamado (mesmo chamado, mesmo horário, mesmo texto antigo).
-- (2) Finalizar o chamado não devolvia a conversa à IA: `ia_pausada_ate` (12 h da escalada) seguia valendo e a IA
--     calava com o chamado já encerrado. Finalizado = a pausa acaba.

create or replace function public.wa_espelho_atualiza_texto() returns trigger
language plpgsql security definer set search_path = public as $$
declare ch uuid;
begin
  if new.autor <> 'pessoa' or new.texto is not distinct from old.texto or nullif(new.texto, '') is null then return new; end if;
  select chamado_id into ch from public.wa_conversas where telefone = new.telefone;
  if ch is null then return new; end if;
  update public.chamados_mensagens m
     set conteudo = new.texto
   where m.chamado_id = ch and m.autor_tipo = 'cliente' and m.canal = 'whatsapp'
     and m.conteudo = coalesce(nullif(old.texto, ''), '[' || coalesce(old.tipo, 'mensagem') || ']')
     and m.criado_em = coalesce(old.ocorrido_em, m.criado_em)
     and m.id = (select m2.id from public.chamados_mensagens m2
                  where m2.chamado_id = ch and m2.autor_tipo = 'cliente' and m2.canal = 'whatsapp'
                    and m2.conteudo = coalesce(nullif(old.texto, ''), '[' || coalesce(old.tipo, 'mensagem') || ']')
                    and m2.criado_em = coalesce(old.ocorrido_em, m2.criado_em)
                  order by m2.criado_em desc limit 1);
  return new;
end $$;

create or replace trigger wa_mensagens_espelho_texto after update of texto on public.wa_mensagens
  for each row execute function public.wa_espelho_atualiza_texto();

create or replace function public.wa_chamado_finalizado_libera_ia() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'finalizado' and old.status is distinct from 'finalizado' then
    update public.wa_conversas set ia_pausada_ate = null where chamado_id = new.id and ia_pausada_ate is not null;
  end if;
  return new;
end $$;

create or replace trigger chamados_finalizado_libera_ia after update of status on public.chamados
  for each row execute function public.wa_chamado_finalizado_libera_ia();
