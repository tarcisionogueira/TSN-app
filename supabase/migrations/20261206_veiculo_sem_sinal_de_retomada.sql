-- 06/12 (dono, "Libere ambos"): só fica fora da busca o veículo que ainda precisa de RETOMADA ("é comum o executado/quem
-- está perdendo o carro esconder. O restante pode aparecer").
--
-- Origem NÃO IDENTIFICADA e 'indefinido' (o anúncio não diz de quem é nem onde está) passa a 'nao_confirmado' — aparece
-- com o selo "Pátio não confirmado" — SE o texto não tiver nenhum sinal de retomada pendente (executado, devedor,
-- depositário, busca e apreensão, penhora, alienação fiduciária, "direitos" sobre o veículo, "em mãos de").
-- Medido em 06/12: 2.986 liberados, 108 seguem fora pelo sinal.
-- JUDICIAL sem prova de recolhimento continua 'indefinido' (fora): é o bem que costuma ficar com o executado.
-- A busca passa a mostrar 'nao_confirmado' (src/pages/BuscaVeiculos.jsx, PATIO_VISIVEL) — o dono reverteu a decisão de 15/10.

create or replace function public.veiculo_sinal_retomada(p_texto text)
returns boolean
language sql
immutable
set search_path to 'public'
as $$
  select coalesce(p_texto, '') ~* '(busca e apreens|n[ãa]o localizad|aguardando localiza|n[ãa]o recolhid|em poder d[oa]|posse d[oa] (executad|devedor)|com [oa] (executad|devedor|parte executada)|em m[ãa]os d|deposit[aá]ri|\mdireitos?\s+(sobre|do|de|aquisitivos)|aliena[cç][aã]o fiduci|\mretomada\M|\mpenhor|\mexecutad[oa]s?\M|\mdevedor)'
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
  -- e origem pátio (detran/removido/apreendido — retomada já feita) saem do 'indefinido' como confirmados.
  if coalesce(new.status_patio, 'indefinido') = 'indefinido'
     and public.veiculo_entrega_voluntaria(new.origem_venda, new.raw, new.titulo) then
    new.status_patio := 'confirmado';
    new.status_patio_motivo := case when new.origem_venda = 'patio'
      then 'origem pátio (detran/removido/apreendido) — bem já recolhido'
      else 'entrega voluntária: comitente ' || replace(new.origem_venda, '_', ' ') || ' (sem execução)' end;
  -- Origem desconhecida e nenhum sinal de retomada no texto: aparece com selo.
  elsif coalesce(new.status_patio, 'indefinido') = 'indefinido'
     and new.origem_venda = 'nao_identificado'
     and not public.veiculo_sinal_retomada(coalesce(new.titulo, '') || ' ' || coalesce(new.descricao, '')) then
    new.status_patio := 'nao_confirmado';
    new.status_patio_motivo := 'origem não identificada e sem sinal de retomada pendente — pátio não confirmado';
  end if;
  return new;
end $function$;

-- Acervo (aplicado em 06/12 em 3 lotes de 1.000, sem statement timeout): nao_identificado 'indefinido' 3.094 → 108.
update public.veiculos_leilao set status_patio = status_patio
 where id in (select id from public.veiculos_leilao where ativo and status_patio = 'indefinido' and origem_venda = 'nao_identificado'
   and not public.veiculo_sinal_retomada(coalesce(titulo,'') || ' ' || coalesce(descricao,'')) limit 1000);
