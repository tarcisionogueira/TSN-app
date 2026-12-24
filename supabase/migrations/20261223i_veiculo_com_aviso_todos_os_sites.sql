-- 23/12 (dono: "Mostrar os 604"): o aviso "Localização não confirmada" passa a valer em todos os sites (linha '*').
-- Ao conferir os 604: 21 não eram veículo (sala, casa, loja, terreno, cadeiras) e 1 dizia "em posse da executada". Ficam fora.
create or replace function public.lote_nao_e_veiculo(p_titulo text)
 returns boolean
 language sql
 immutable
 set search_path to 'public', 'pg_temp'
as $function$
  with t as (select btrim(regexp_replace(lower(coalesce(p_titulo,'')), '^(lote\s*\d+\s*[-:.]?\s*|ve[íi]culo\s*:\s*)', '')) as s)
  select s ~ '^(cota\y|cotas\y|carta de cr[eé]dito|container|cont[eê]iner|\d*\s*miniaturas?|motor(es)?\y|cabine\y|carroceria\y|caixa\y|caixote|eixos?\y|bal[ãa]o\y|equipamento|compactador|cromat|analisador|cadeiras?\y|patinete|pe[çc]as?\y|kit\y|pneus?\y|rodas?\y|sucata de (estrutura|diferencial|motor|pe[çc]as))'
      or s ~ '[aá]rea de viv[eê]ncia|cons[oó]rcio'
      or s ~ '^(sala|casa(?!\s+de\s+roda)|apartamento|loja|lote vago|terreno|gleba|galp[ãa]o|pr[ée]dio)\y'
      or s ~ '^\d+\s+cadeiras|direitos d[oe] im[óo]vel|matr[íi]cula\s+(n[ºo°.]*\s*)?\d'
  from t;
$function$;

create or replace function public.trg_veiculo_origem_venda()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_texto text := coalesce(new.titulo, '') || ' ' || coalesce(new.descricao, '');
begin
  new.origem_venda := public.classificar_origem_veiculo(new.fonte, new.raw, new.titulo, new.descricao, new.modalidade);
  if new.origem_venda = 'nao_identificado' and new.origem_edital is not null then
    new.origem_venda := new.origem_edital;
  end if;
  if coalesce(new.status_patio, 'indefinido') = 'indefinido'
     and public.veiculo_entrega_voluntaria(new.origem_venda, new.raw, new.titulo) then
    new.status_patio := 'confirmado';
    new.status_patio_motivo := case when new.origem_venda = 'patio'
      then 'origem pátio (detran/removido/apreendido) — bem já recolhido'
      else 'entrega voluntária: comitente ' || replace(new.origem_venda, '_', ' ') || ' (sem execução)' end;
  elsif coalesce(new.status_patio, 'indefinido') = 'indefinido'
     and new.origem_venda = 'nao_identificado'
     and not public.veiculo_sinal_retomada(v_texto) then
    new.status_patio := 'nao_confirmado';
    new.status_patio_motivo := 'origem não identificada e sem sinal de retomada pendente — pátio não confirmado';
  elsif new.status_patio = 'nao_confirmado'
     and new.origem_venda = 'judicial'
     and public.veiculo_posse_com_pessoa(v_texto) then
    new.status_patio := 'indefinido';
    new.status_patio_motivo := 'judicial com o bem em poder de depositário/executado — precisa de retomada';
  end if;
  new.exibir_com_aviso := coalesce(new.status_patio, 'indefinido') = 'indefinido'
    and coalesce(new.status_patio_motivo, '') not like '%precisa de retomada%'
    and not public.veiculo_posse_com_pessoa(v_texto)
    and v_texto !~* 'posse d[oa]s? (executad|devedor|r[ée]u)'
    and not public.lote_nao_e_veiculo(new.titulo)
    and exists (select 1 from public.veiculo_fonte_com_aviso f where f.fonte in (new.fonte, '*'));
  return new;
end $function$;

insert into public.veiculo_fonte_com_aviso (fonte, motivo) values ('*', 'dono, 23/12: mostrar os 604 (todos os sites)') on conflict (fonte) do nothing;
comment on table public.veiculo_fonte_com_aviso is 'Fontes em que o veículo de localização indefinida aparece com aviso (dono, 23/12). ''*'' = todas. Só servidor.';

update public.veiculos_leilao set status_patio = status_patio
 where ativo and (status_patio = 'indefinido' or public.lote_nao_e_veiculo(titulo));

update public.regra_negocio set valor = '{"escopo":"todas_as_fontes"}',
  descricao = 'Dono, 23/12 ("Mostrar com aviso" e "Mostrar os 604"): em todos os sites, veículo cujo pátio não foi confirmado nem descartado aparece com "Localização não confirmada". Se o texto diz que está com o devedor/depositário, segue fora. E-mails de oportunidade não incluem.'
 where chave = 'veiculo.localizacao_com_aviso';
