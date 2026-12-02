-- 02/12 (b) — PC e celular em PARALELO na fila de documentos bloqueados, sem pegar o mesmo lote.
-- A versão de 02/12 só LIA a fila; o worker marcava 'processando' um lote por vez, no laço. Duas máquinas rodando
-- juntas recebiam a mesma lista de 60 e a segunda refazia o trabalho da primeira (mesmo PDF, mesmo site, dobro de
-- acesso — que é o que provoca bloqueio). Agora a função RESERVA na hora (FOR UPDATE SKIP LOCKED + 'processando'):
-- cada máquina leva um pedaço diferente. Lote largado em 'processando' (rodada morta) volta pela regra de 1 h que
-- documentos_fila_proxima já tem.
create or replace function public.documentos_fila_bloqueados(p_limite integer default 40)
returns table(imovel_id uuid, tentativas integer, prioridade integer)
language sql volatile security invoker set search_path to 'public'
as $$
  with alvo as (
    select f.imovel_id
      from public.documentos_fila f
      join public.imoveis_leilao i on i.id = f.imovel_id
     where f.status = 'bloqueado' and i.ativo
       and coalesce(f.processado_em, f.criado_em) < now() - interval '6 hours'
     order by (f.solicitado_em > now() - interval '3 days') desc nulls last, f.processado_em nulls first
     limit greatest(1, least(coalesce(p_limite, 40), 200))
     for update of f skip locked
  )
  update public.documentos_fila f
     set status = 'processando', processado_em = now()
    from alvo
   where f.imovel_id = alvo.imovel_id
  returning f.imovel_id, coalesce(f.tentativas, 0), 4;
$$;
