-- Pendência #668 (14/12): o teto do split do Explorador juntava as cobranças pendentes pela carteira ATUAL do parceiro.
-- Depois de uma troca de carteira (13/12), as cobranças abertas com a carteira antiga sumiam da conta e o teto podia
-- passar. Agora junta por QUALQUER carteira que foi do parceiro (atual + histórico). Mesma assinatura e mesma saída.
create or replace function public.split_previsto_pendente(p_benef uuid, p_exceto uuid default null::uuid)
 returns numeric
 language sql
 stable
 set search_path to 'public'
as $function$
  -- Regra de negócio aplicada aqui: comissao.split_asaas_direto
  select coalesce(sum(v), 0)::numeric from (
    select round(c.valor * c.split_pct / 100.0, 2) v
      from compras_produtos c
     where c.status = 'pendente' and c.criado_em > now() - interval '7 days'
       and c.id is distinct from p_exceto and coalesce(c.split_pct, 0) > 0
       and lower(c.split_wallet_id) in (
         select lower(s.wallet_id) from parceiro_split s where s.user_id = p_benef
         union select lower(h.wallet_id) from parceiro_split_historico h where h.user_id = p_benef)
    union all
    select (e->>'valor')::numeric
      from compras_produtos c, jsonb_array_elements(coalesce(c.split_rede, '[]'::jsonb)) e
     where c.status = 'pendente' and c.criado_em > now() - interval '7 days'
       and c.id is distinct from p_exceto and e->>'user_id' = p_benef::text
  ) x
$function$;
