-- WhatsApp com DOIS canais ao mesmo tempo (29/11, dono): o número via QR code (Evolution, não
-- oficial — serve para grupos grandes e mensagem ativa em texto livre) e a Cloud API oficial
-- (quando o chip novo chegar). Cada conversa lembra por onde a pessoa falou por último, e a
-- resposta — da IA ou da equipe na tela de Atendimento — sai pelo MESMO canal.

alter table public.wa_conversas
  add column if not exists canal text check (canal in ('evolution', 'oficial'));
alter table public.wa_mensagens
  add column if not exists canal text check (canal in ('evolution', 'oficial'));

-- O título do chamado diz por qual número a pessoa chegou (a equipe vê na lista do Atendimento).
create or replace function public.wa_espelhar_no_chamado()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  c        public.wa_conversas%rowtype;
  ch_id    uuid;
  ch_st    text;
  rotulo   text;
  via      text;
begin
  if new.chamado_msg_id is not null then return new; end if;
  select * into c from public.wa_conversas where telefone = new.telefone;
  if not found then return new; end if;

  if c.chamado_id is not null then
    select id, status into ch_id, ch_st from public.chamados where id = c.chamado_id;
  end if;
  rotulo := coalesce(nullif(c.nome, ''), case when new.telefone like '%@%' then 'contato' else '+' || new.telefone end);
  via := case coalesce(new.canal, c.canal) when 'evolution' then 'WhatsApp (QR)' when 'oficial' then 'WhatsApp oficial' else 'WhatsApp' end;

  if ch_id is null or ch_st = 'finalizado' then
    insert into public.chamados (user_id, user_nome, titulo, status, canal, origem, segmento, criado_em, atualizado_em)
    values (c.user_id, rotulo, left(via || ' · ' || rotulo, 80),
            case when new.autor = 'pessoa' then 'aberto' else 'saudacao' end,
            'whatsapp', 'whatsapp',
            case when c.user_id is not null then public.wa_segmento_do_usuario(c.user_id) end,
            now(), now())
    returning id, status into ch_id, ch_st;
    update public.wa_conversas set chamado_id = ch_id where telefone = new.telefone;
  end if;

  insert into public.chamados_mensagens (chamado_id, autor_tipo, autor_nome, conteudo, canal, criado_em)
  values (ch_id,
          case new.autor when 'pessoa' then 'cliente' when 'ia' then 'ia' else 'atendente' end,
          case new.autor when 'pessoa' then rotulo when 'ia' then 'BidPro Assistente' else 'Equipe (celular)' end,
          coalesce(nullif(new.texto, ''), '[' || coalesce(new.tipo, 'mensagem') || ']'),
          'whatsapp', coalesce(new.ocorrido_em, now()));

  update public.chamados
     set atualizado_em = now(),
         status = case when new.autor = 'pessoa' and status = 'saudacao' then 'aberto' else status end
   where id = ch_id;
  return new;
end $$;
