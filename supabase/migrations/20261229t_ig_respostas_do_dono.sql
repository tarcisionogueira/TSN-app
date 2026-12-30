-- 29/12 (dono): as respostas públicas dele no Instagram estavam gravadas como mensagem de seguidor (o comentário chega
-- com o outro id da mesma conta). Corrige o histórico; daqui para a frente quem acerta é api/instagram-webhook.js.
-- APLICAR SÓ DEPOIS do deploy: antes dele, o webhook continua gravando errado. Pode rodar mais de uma vez.
begin;

-- 1. O rascunho que a IA escreveu para o próprio dono sai da caixa.
update public.ig_rascunho
   set descartado_em = now(), descartado_motivo = 'Era resposta do próprio dono (29/12)'
 where ig_user_id = '17841400563334157' and enviado_em is null and descartado_em is null;

-- 2. "@fulana texto" vai para a conversa da fulana, com autor = dono.
update public.ig_mensagens m
   set ig_user_id = c.ig_user_id, autor = 'dono', direcao = 'enviada', respondida = true, classe = null, classe_conf = null
  from public.ig_conversas c
 where m.ig_user_id = '17841400563334157' and m.origem = 'comentario'
   and c.ig_user_id <> '17841400563334157'
   and lower(c.username) = lower(substring(m.texto from '^@([A-Za-z0-9._]+)\s+\S'));

-- 3. O que sobrou sai da fila. Com @ de quem não está em ig_conversas ainda é a voz dele; sem @ é automação ou
--    comentário solto e não vira exemplo.
update public.ig_mensagens
   set respondida = true, classe = null, classe_conf = null,
       autor = case when autor <> 'pessoa' then autor when texto ~ '^@[A-Za-z0-9._]+\s+\S' then 'dono' else 'bot' end, direcao = 'enviada'
 where ig_user_id = '17841400563334157' and origem = 'comentario';

commit;
