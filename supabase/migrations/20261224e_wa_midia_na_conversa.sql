-- MÍDIA NA CONVERSA (24/12, dono): figurinha, foto, vídeo e documento do WhatsApp passam a aparecer no Atendimento.
-- A função é a de 20261219d com um ramo a mais em `anexos`.
CREATE OR REPLACE FUNCTION public.wa_espelhar_no_chamado()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  if ch_id is null then
    insert into public.chamados (user_id, user_nome, titulo, status, canal, origem, segmento, atendente_id, atendente_nome, criado_em, atualizado_em)
    values (c.user_id, rotulo, left(via || ' · ' || rotulo, 80),
            case when new.autor = 'pessoa' then 'aberto' else 'saudacao' end,
            'whatsapp', 'whatsapp',
            case when c.user_id is not null then public.wa_segmento_do_usuario(c.user_id) end,
            at_id, at_nome,
            now(), now())
    returning id, status into ch_id, ch_st;
    update public.wa_conversas set chamado_id = ch_id where telefone = new.telefone;
  elsif ch_st = 'finalizado' then
    -- 19/12: reabre o MESMO chamado (o operador vê a conversa inteira, não um chamado novo vazio).
    update public.chamados
       set status = case new.autor when 'pessoa' then 'aberto' when 'ia' then 'saudacao' else 'em_atendimento' end,
           atualizado_em = now()
     where id = ch_id
    returning status into ch_st;
    insert into public.chamados_mensagens (chamado_id, autor_tipo, autor_nome, conteudo, canal, criado_em, anexos)
    values (ch_id, 'sistema', 'Sistema',
            case when new.autor = 'pessoa' then 'Atendimento reaberto: a pessoa voltou a escrever.'
                 else 'Atendimento reaberto: nova mensagem enviada nesta conversa.' end,
            'whatsapp', coalesce(new.ocorrido_em, now()) - interval '1 millisecond', '[]'::jsonb);
  end if;
  insert into public.chamados_mensagens (chamado_id, autor_tipo, autor_nome, conteudo, canal, criado_em, anexos)
  values (ch_id,
          case new.autor when 'pessoa' then 'cliente' when 'ia' then 'ia' else 'atendente' end,
          case new.autor when 'pessoa' then rotulo when 'ia' then 'BidPro Assistente' else 'Equipe (celular)' end,
          coalesce(nullif(new.texto, ''), '[' || coalesce(new.tipo, 'mensagem') || ']'),
          'whatsapp', coalesce(new.ocorrido_em, now()),
          case when new.tipo in ('audio', 'audioMessage') and new.midia is not null
               then jsonb_build_array(jsonb_build_object('tipo', 'audio_wa', 'wa_msg_id', new.id, 'nome', 'Áudio do WhatsApp'))
               -- 24/12: foto, figurinha, vídeo e documento também aparecem na conversa (/api/wa-midia).
               when new.midia is not null and new.autor = 'pessoa' and new.tipo in ('image','imageMessage','sticker','stickerMessage','video','videoMessage','document','documentMessage')
               then jsonb_build_array(jsonb_build_object('tipo', 'midia_wa', 'wa_msg_id', new.id, 'nome', 'Arquivo do WhatsApp',
                      'especie', case when new.tipo like 'image%' then 'imagem' when new.tipo like 'sticker%' then 'figurinha' when new.tipo like 'video%' then 'video' else 'documento' end))
               else '[]'::jsonb end);
  update public.chamados
     set atualizado_em = now(),
         status = case when new.autor = 'pessoa' and status = 'saudacao' then 'aberto' else status end,
         atendente_id = coalesce(atendente_id, at_id),
         atendente_nome = case when atendente_id is null then at_nome else atendente_nome end
   where id = ch_id;
  return new;
end $function$;

-- As que já chegaram com o arquivo identificado (mesmo critério de 20261213_wa_audio_no_painel.sql).
update public.chamados_mensagens cm
   set anexos = jsonb_build_array(jsonb_build_object('tipo', 'midia_wa', 'wa_msg_id', w.id, 'nome', 'Arquivo do WhatsApp',
                  'especie', case when w.tipo like 'image%' then 'imagem' else 'documento' end))
  from public.wa_mensagens w
  join public.wa_conversas v on v.telefone = w.telefone
 where w.tipo in ('image', 'document') and w.midia is not null and w.autor = 'pessoa'
   and cm.chamado_id = v.chamado_id and cm.canal = 'whatsapp' and cm.autor_tipo = 'cliente'
   and coalesce(cm.anexos, '[]'::jsonb) = '[]'::jsonb and cm.criado_em = w.ocorrido_em and cm.conteudo = w.texto;
