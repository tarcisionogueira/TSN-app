-- 04/12 (#560): o /api/codigo-email lia `tentativas`, comparava o código e gravava tentativas+1 em
-- passos separados. N palpites PARALELOS liam o mesmo valor e todos passavam do teste `< 5` — o
-- limite de 5 tentativas por código não valia contra força bruta concorrente. Aqui a linha é
-- TRAVADA (for update) e a decisão inteira acontece numa transação só: os palpites entram em fila.
-- Compara o HASH (sha do código com o e-mail, calculado no servidor), nunca o código cru.
-- Devolve: 'ok' (consome o código) · 'incorreto' · 'esgotado' · 'expirado'.
create or replace function public.verificacao_email_tentar(p_email text, p_hash text)
returns text
language plpgsql
set search_path to 'public'
as $function$
declare
  v record;
begin
  select codigo_hash, expira_em, tentativas into v
    from public.verificacao_email_codigo where email = p_email for update;
  if not found or v.expira_em <= clock_timestamp() then return 'expirado'; end if;
  if v.tentativas >= 5 then return 'esgotado'; end if;
  if v.codigo_hash = p_hash then
    -- uso único: vence no PASSADO (now() é fixo na transação; "vence agora" deixava o mesmo código valer 2×)
    update public.verificacao_email_codigo set expira_em = clock_timestamp() - interval '1 minute' where email = p_email;
    return 'ok';
  end if;
  update public.verificacao_email_codigo set tentativas = tentativas + 1 where email = p_email;
  return case when v.tentativas + 1 >= 5 then 'esgotado' else 'incorreto' end;
end;
$function$;
