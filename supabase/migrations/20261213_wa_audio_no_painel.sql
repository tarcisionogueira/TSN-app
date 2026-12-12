-- Áudio do WhatsApp audível no painel de Atendimento (12/12, dono: "continua igual sem poder ler a transcrição ou
-- ouvir"). O espelho no chamado passa a levar em `anexos` a referência à mensagem de origem; o painel toca pelo
-- /api/wa-audio (só equipe), que lê o arquivo do bucket privado ou baixa da Meta na hora.
create or replace function public.wa_espelhar_no_chamado()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  c        public.wa_conversas%rowtype;
  ch_id    uuid;
  ch_st    text;
  rotulo   text;
  via      text;
  at_id    uuid;
  at_nome  text;
begin
  if new.chamado_msg_id is not null then return new; end if;
  select * into c from public.wa_conversas where telefone = new.telefone;
  if not found then return new; end if;
  if c.chamado_id is not null then
    select id, status into ch_id, ch_st from public.chamados where id = c.chamado_id;
  end if;
  select a.id, a.nome into at_id, at_nome from public.wa_atendente_para(new.telefone, case when new.autor = 'pessoa' then new.texto end) a;
  rotulo := coalesce(nullif(c.nome, ''), case when new.telefone like '%@%' then 'contato' else '+' || new.telefone end);
  via := case coalesce(new.canal, c.canal) when 'evolution' then 'WhatsApp (QR)' when 'oficial' then 'WhatsApp oficial' else 'WhatsApp' end;
  if ch_id is null or ch_st = 'finalizado' then
    insert into public.chamados (user_id, user_nome, titulo, status, canal, origem, segmento, atendente_id, atendente_nome, criado_em, atualizado_em)
    values (c.user_id, rotulo, left(via || ' · ' || rotulo, 80),
            case when new.autor = 'pessoa' then 'aberto' else 'saudacao' end,
            'whatsapp', 'whatsapp',
            case when c.user_id is not null then public.wa_segmento_do_usuario(c.user_id) end,
            at_id, at_nome,
            now(), now())
    returning id, status into ch_id, ch_st;
    update public.wa_conversas set chamado_id = ch_id where telefone = new.telefone;
  end if;
  insert into public.chamados_mensagens (chamado_id, autor_tipo, autor_nome, conteudo, canal, criado_em, anexos)
  values (ch_id,
          case new.autor when 'pessoa' then 'cliente' when 'ia' then 'ia' else 'atendente' end,
          case new.autor when 'pessoa' then rotulo when 'ia' then 'BidPro Assistente' else 'Equipe (celular)' end,
          coalesce(nullif(new.texto, ''), '[' || coalesce(new.tipo, 'mensagem') || ']'),
          'whatsapp', coalesce(new.ocorrido_em, now()),
          case when new.tipo in ('audio', 'audioMessage') and new.midia is not null
               then jsonb_build_array(jsonb_build_object('tipo', 'audio_wa', 'wa_msg_id', new.id, 'nome', 'Áudio do WhatsApp'))
               else '[]'::jsonb end);
  update public.chamados
     set atualizado_em = now(),
         status = case when new.autor = 'pessoa' and status = 'saudacao' then 'aberto' else status end,
         atendente_id = coalesce(atendente_id, at_id),
         atendente_nome = case when atendente_id is null then at_nome else atendente_nome end
   where id = ch_id;
  return new;
end $function$;

-- Áudios já espelhados: liga pela conversa (o chamado da pessoa) + mesmo instante + autor cliente + marcador [áudio].
update public.chamados_mensagens cm
   set anexos = jsonb_build_array(jsonb_build_object('tipo', 'audio_wa', 'wa_msg_id', w.id, 'nome', 'Áudio do WhatsApp'))
  from public.wa_mensagens w
 where w.tipo in ('audio', 'audioMessage') and w.midia is not null and w.direcao = 'recebida'
   and cm.canal = 'whatsapp' and cm.autor_tipo = 'cliente' and coalesce(cm.anexos, '[]'::jsonb) = '[]'::jsonb
   and cm.criado_em = w.ocorrido_em and cm.conteudo like '[áudio]%'
   and cm.chamado_id in (select c.id from public.chamados c join public.wa_conversas v on v.telefone = w.telefone
                          where c.canal = 'whatsapp' and (c.id = v.chamado_id or c.user_nome = coalesce(nullif(v.nome, ''), '+' || v.telefone)));
