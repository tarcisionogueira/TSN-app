-- 06/12 (dono): "carros que precise fazer retomada não tenho interesse, pois é comum o executado/quem está perdendo o carro
-- esconder. O restante pode aparecer." Origem PÁTIO (detran, removido, apreendido, custódia) é retomada JÁ FEITA: entra
-- junto com órgão público, seguradora e corporativo com prova. Acervo: +95 (994 de origem pátio visíveis).
-- Judicial sem prova de recolhimento continua fora (é o bem que costuma ficar com o executado como depositário).
-- Aplicado em duas migrações: veiculo_origem_patio_visivel e veiculo_origem_patio_visivel_acervo.
create or replace function public.veiculo_entrega_voluntaria(p_origem text, p_raw jsonb, p_titulo text)
returns boolean
language sql
immutable
set search_path to 'public'
as $$
  select case
    when lower(coalesce(p_titulo, '')) ~ '\mdireitos?\M' then false
    when p_origem in ('orgao_publico', 'seguradora', 'patio') then true
    when p_origem = 'corporativo' then
         lower(coalesce(p_raw->>'lot_origin', '')) in ('frota', 'lojista', 'empresa')
      or (lower(coalesce(p_raw->'auction'->>'desc', '') || ' ' || coalesce(p_raw->>'auction_name', '') || ' '
               || coalesce(p_raw->'store'->>'name', '') || ' ' || coalesce(p_raw->>'client_name', '') || ' ' || coalesce(p_titulo, ''))
          ~ '\m(corporativo|frota|locadora|localiza|unidas|movida|ltda|s/a|eireli|cooperativa|transportes|transportadora|distribuidora|log[ií]stica|energia|petrobras|cpfl|coelba|comg[aá]s|neoenergia|heineken|jadlog|cargill|pepsico|fedex)\M')
    else false
  end
$$;

create or replace function public.trg_veiculo_origem_venda()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  new.origem_venda := public.classificar_origem_veiculo(new.fonte, new.raw, new.titulo, new.descricao, new.modalidade);
  if new.origem_venda = 'nao_identificado' and new.origem_edital is not null then
    new.origem_venda := new.origem_edital;
  end if;
  -- 06/12 (dono): só fica fora o veículo que ainda precisa de RETOMADA. Órgão público, seguradora, corporativo com prova
  -- e origem pátio (detran/removido/apreendido — retomada já feita) saem do 'indefinido'.
  if coalesce(new.status_patio, 'indefinido') = 'indefinido'
     and public.veiculo_entrega_voluntaria(new.origem_venda, new.raw, new.titulo) then
    new.status_patio := 'confirmado';
    new.status_patio_motivo := case when new.origem_venda = 'patio'
      then 'origem pátio (detran/removido/apreendido) — bem já recolhido'
      else 'entrega voluntária: comitente ' || replace(new.origem_venda, '_', ' ') || ' (sem execução)' end;
  end if;
  return new;
end $function$;

update public.veiculos_leilao set status_patio = status_patio
 where ativo and status_patio = 'indefinido' and origem_venda = 'patio'
   and public.veiculo_entrega_voluntaria(origem_venda, raw, titulo);
