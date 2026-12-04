-- 04/12 (#558): pedido cuja 3ª tentativa morreu no meio (timeout da função) ficava em 'processando' PARA
-- SEMPRE — a RPC só devolve pedido com tentativas < 3, e ninguém mais o tocava. Agora, antes de pegar o
-- próximo, encerra como 'falha' (com o motivo) o que está preso há mais de 15 min sem tentativa sobrando.
create or replace function public.relatorio_pedido_pegar()
 returns setof relatorio_pedidos
 language sql
 security definer
 set search_path to 'public'
as $function$
  update public.relatorio_pedidos
     set status = 'falha', concluido_em = now(),
         erro = coalesce(erro || ' · ', '') || 'tempo esgotado na última tentativa (processando > 15 min)'
   where status = 'processando' and tentativas >= 3 and iniciado_em < now() - interval '15 minutes';

  update public.relatorio_pedidos p
     set status = 'processando', iniciado_em = now(), tentativas = p.tentativas + 1
   where p.id = (
     select id from public.relatorio_pedidos
      where (status = 'pendente' or (status = 'processando' and iniciado_em < now() - interval '15 minutes'))
        and tentativas < 3
      order by criado_em
      limit 1
      for update skip locked)
  returning p.*;
$function$;
