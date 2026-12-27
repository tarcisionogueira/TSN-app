-- 27/12: a mesma pessoa aparecia com DOIS chamados quando mandava as duas primeiras mensagens juntas (34 ms de diferença).
-- Um ficava só com a primeira frase, sem a resposta do Fred: parecia que a IA tinha parado.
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
  -- 27/12: duas primeiras mensagens no mesmo instante abriam dois chamados. Sem chamado ainda, trava a linha da
  -- conversa: a segunda espera a primeira terminar e relê o chamado que ela criou.
  if c.chamado_id is null then
    select * into c from public.wa_conversas where telefone = new.telefone for update;
  end if;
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

-- Conserto do único par existente: a primeira frase volta para a conversa viva e o chamado vazio é encerrado (nada é apagado).
update public.chamados_mensagens set chamado_id = '14805c43-d214-4653-bfa6-05b573e0577f'
 where chamado_id = 'a2eb179b-e2bb-4e50-a332-994f7f2b075e';
update public.chamados set status = 'finalizado', atualizado_em = now()
 where id = 'a2eb179b-e2bb-4e50-a332-994f7f2b075e'
   and not exists (select 1 from public.wa_conversas w where w.chamado_id = chamados.id);
