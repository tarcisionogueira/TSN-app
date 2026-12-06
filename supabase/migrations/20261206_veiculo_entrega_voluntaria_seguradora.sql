-- 06/12 (dono: "Sim, incluir") — veículo de SEGURADORA também é entrega voluntária e aparece na busca, como órgão público
-- e corporativo (20261206_veiculo_entrega_voluntaria.sql). A origem 'seguradora' só sai de classificar_origem_veiculo
-- DEPOIS do teste de judicial, então execução continua de fora. Acervo em 06/12: 35 do SODRE ("BANCO, SEGURADORAS, ETC").
create or replace function public.veiculo_entrega_voluntaria(p_origem text, p_raw jsonb, p_titulo text)
returns boolean
language sql
immutable
set search_path to 'public'
as $$
  select case
    when lower(coalesce(p_titulo, '')) ~ '\mdireitos?\M' then false
    when p_origem in ('orgao_publico', 'seguradora') then true
    when p_origem = 'corporativo' then
         lower(coalesce(p_raw->>'lot_origin', '')) in ('frota', 'lojista', 'empresa')
      or (lower(coalesce(p_raw->'auction'->>'desc', '') || ' ' || coalesce(p_raw->>'auction_name', '') || ' '
               || coalesce(p_raw->'store'->>'name', '') || ' ' || coalesce(p_raw->>'client_name', '') || ' ' || coalesce(p_titulo, ''))
          ~ '\m(corporativo|frota|locadora|localiza|unidas|movida|ltda|s/a|eireli|cooperativa|transportes|transportadora|distribuidora|log[ií]stica|energia|petrobras|cpfl|coelba|comg[aá]s|neoenergia|heineken|jadlog|cargill|pepsico|fedex)\M')
    else false
  end
$$;

-- Acervo (aplicado como migração separada em 06/12): 35 → confirmado.
update public.veiculos_leilao set status_patio = status_patio
 where ativo and status_patio = 'indefinido' and origem_venda = 'seguradora'
   and public.veiculo_entrega_voluntaria(origem_venda, raw, titulo);
