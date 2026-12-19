-- 19/12 (dono): "encerrar o atendimento quando concluir a janela das 24h. se a pessoa retornar a conversa, reabre.
-- o operador deve ter acesso ao historico da conversa."
--
-- Antes: a despedida da IA só fechava chamado `aberto`/`saudacao`; chamado com HUMANO conduzindo
-- (`aguardando_atendente`/`em_atendimento`) ficava aberto para sempre (58 em "Abertas", 57 com a janela vencida).
-- E quando a pessoa voltava, o gatilho abria um chamado NOVO — o operador via a conversa começando do zero.
--
-- 1) wa_encerrar_janelas_vencidas(): chamado de WhatsApp oficial cuja última mensagem DA PESSOA tem mais de 24 h
--    vira `finalizado`, com uma nota de sistema. Fica de fora: `precisa_dono` (decisão pendente do dono) e chamado
--    em que a equipe mandou modelo DEPOIS que a janela fechou (espera a resposta por mais 24 h a partir do modelo).
--    SECURITY INVOKER: quem chama é o cron com a service key; um usuário só alcança o que a RLS já deixa.
-- 2) wa_espelhar_no_chamado: conversa com chamado finalizado REABRE o mesmo chamado (histórico inteiro no lugar).
--    Pessoa escreveu → `aberto` (a IA conduz, como era ao abrir um novo); equipe mandou modelo → `em_atendimento`;
--    IA/disparo → `saudacao`. Uma nota de sistema marca a retomada.
-- 3) wa_historico_anterior(p_chamado): mensagens da MESMA conversa anteriores a este chamado (chamados antigos
--    que nasceram separados antes desta mudança). Mesmo guarda de wa_perfil_do_chamado.

create or replace function public.wa_encerrar_janelas_vencidas(p_limite int default 100)
returns integer
language plpgsql
security invoker
set search_path to 'public'
as $function$
declare n int;
begin
  with alvo as (
    select ch.id
      from public.chamados ch
      join public.wa_conversas w on w.chamado_id = ch.id
     where ch.status in ('aberto', 'aguardando_atendente', 'em_atendimento')
       and ch.canal = 'whatsapp'
       and w.canal = 'oficial'
       and w.ultima_msg_deles_em < now() - interval '24 hours'
       and not coalesce(ch.precisa_dono, false)
       and not exists (
         select 1 from public.chamados_mensagens m
          where m.chamado_id = ch.id and m.autor_tipo = 'atendente'
            and m.criado_em > w.ultima_msg_deles_em + interval '24 hours'
            and m.criado_em > now() - interval '24 hours')
     limit greatest(1, least(coalesce(p_limite, 100), 500))
     for update of ch skip locked
  ), fechados as (
    update public.chamados ch
       set status = 'finalizado', atualizado_em = now()
      from alvo
     where ch.id = alvo.id and ch.status <> 'finalizado'
    returning ch.id
  )
  insert into public.chamados_mensagens (chamado_id, autor_tipo, autor_nome, conteudo, canal, criado_em, anexos)
  select id, 'sistema', 'Sistema',
         'Atendimento encerrado: a janela de 24 h do WhatsApp terminou sem nova mensagem da pessoa. Se ela voltar a escrever, este atendimento reabre aqui, com todo o histórico.',
         'whatsapp', now(), '[]'::jsonb
    from fechados;
  get diagnostics n = row_count;
  return n;
end $function$;

revoke all on function public.wa_encerrar_janelas_vencidas(int) from public, anon;
grant execute on function public.wa_encerrar_janelas_vencidas(int) to service_role;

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
               else '[]'::jsonb end);
  update public.chamados
     set atualizado_em = now(),
         status = case when new.autor = 'pessoa' and status = 'saudacao' then 'aberto' else status end,
         atendente_id = coalesce(atendente_id, at_id),
         atendente_nome = case when atendente_id is null then at_nome else atendente_nome end
   where id = ch_id;
  return new;
end $function$;

create or replace function public.wa_historico_anterior(p_chamado uuid, p_limite int default 200)
returns table(id bigint, autor text, tipo text, texto text, criado_em timestamptz)
language sql
stable
security definer
set search_path to 'public'
as $function$
  select x.id, x.autor, x.tipo, x.texto, x.criado_em from (
    select m.id, m.autor, m.tipo, m.texto, coalesce(m.ocorrido_em, m.criado_em) as criado_em
      from wa_conversas w
      join wa_mensagens m on m.telefone = w.telefone
     where w.chamado_id = p_chamado
       and exists (select 1 from perfis p where p.id = auth.uid() and p.role in ('admin','analista','consultor'))
       and public.atendente_ve_chamado(p_chamado)
       and coalesce(m.ocorrido_em, m.criado_em) < coalesce(
             (select min(cm.criado_em) from chamados_mensagens cm where cm.chamado_id = p_chamado),
             (select ch.criado_em from chamados ch where ch.id = p_chamado))
     order by coalesce(m.ocorrido_em, m.criado_em) desc
     limit greatest(1, least(coalesce(p_limite, 200), 500))
  ) x order by x.criado_em asc
$function$;

revoke all on function public.wa_historico_anterior(uuid, int) from public, anon;
grant execute on function public.wa_historico_anterior(uuid, int) to authenticated;
