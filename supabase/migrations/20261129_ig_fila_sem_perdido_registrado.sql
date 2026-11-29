-- #517 (29/11): o robô de rascunhos do Instagram parou em 16/11 sem nenhum erro.
-- `ig_fila_resposta()` ordena por VENCIMENTO e nunca tirava da fila o item vencido que JÁ virou rascunho
-- `acao='perdido'` (a perda já está contada). Em 16/11 esses itens chegaram a 200 — exatamente o
-- `limite: TETO_ITENS * 8` que o instagram-responder-cron pede —, o cron passou a receber só eles, descartá-los
-- por "já tem rascunho" e responder `gravados: 0` com 200 OK. 34 mensagens novas ficaram sem rascunho (11 ainda
-- dentro da janela). `ig_janela_a_queimar()` lê a mesma fila com limite 500 e entupiria do mesmo jeito.
-- Conserto: vencido COM rascunho sai da fila. Vencido SEM rascunho continua (o cron ainda precisa contá-lo como
-- perdido) e item vivo continua sempre, com ou sem rascunho (a revisão do dono e o alarme de janela o usam).
create or replace function public.ig_fila_resposta(limite integer default 50)
 returns table(ig_user_id text, mid text, origem text, texto text, ocorrido timestamp with time zone, janela text,
               vence_em timestamp with time zone, horas_restantes numeric, expirado boolean, classe text,
               autonomo boolean, estado text, username text)
 language sql
 stable security definer
 set search_path to 'public'
as $function$
  with recebidas as (
    select m.*, coalesce(m.ocorrido_em, m.criado_em) as quando
      from public.ig_mensagens m
     where m.direcao = 'recebida'
       and not m.respondida
  ),
  dm as (
    select distinct on (r.ig_user_id) r.*
      from recebidas r
     where r.origem in ('dm', 'story')
     order by r.ig_user_id, r.quando desc
  ),
  com as (
    select r.* from recebidas r where r.origem = 'comentario'
  ),
  tudo as (
    select d.*, 'dm_24h' as jan,
           coalesce(c.ultima_msg_deles_em, d.quando) + interval '24 hours' as vence
      from dm d left join public.ig_conversas c on c.ig_user_id = d.ig_user_id
    union all
    select m.*, 'private_reply', m.quando + interval '7 days' from com m
  )
  select t.ig_user_id,
         t.mid,
         t.origem,
         t.texto,
         t.quando,
         t.jan,
         t.vence,
         round(extract(epoch from (t.vence - now())) / 3600.0, 2),
         t.vence <= now(),
         coalesce(t.classe, 'outro'),
         coalesce(cl.autonomo, false),
         coalesce(cv.estado, 'bot'),
         cv.username
    from tudo t
    left join public.ig_classe    cl on cl.chave = t.classe and cl.ativo
    left join public.ig_conversas cv on cv.ig_user_id = t.ig_user_id
   where coalesce(cv.estado, 'bot') = 'bot'
     and not (t.vence <= now() and exists (select 1 from public.ig_rascunho r where r.mid_origem = t.mid))
   order by t.vence asc, coalesce(cl.prioridade, 50) asc
   limit greatest(limite, 1);
$function$;
