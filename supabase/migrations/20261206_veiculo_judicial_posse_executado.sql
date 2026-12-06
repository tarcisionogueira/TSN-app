-- 06/12 (dono, "Sim, esconda"): judicial 'nao_confirmado' cujo texto diz que o bem está com uma PESSOA (depositário
-- nomeado, "em poder do", "com o executado", "em mãos de") ou que ainda precisa ser buscado (busca e apreensão, não
-- localizado) volta a 'indefinido' — fora da busca e do e-mail. Medido: 69 de 215 (os outros 3 eram depositário leiloeiro/público). Na amostra, o depositário era quase sempre
-- pessoa física e várias vezes "o próprio executado"; as exceções seguras são "Depositário: Leiloeiro" e "Depositário
-- Público" (depósito oficial), que continuam visíveis.

create or replace function public.veiculo_posse_com_pessoa(p_texto text)
returns boolean
language sql
immutable
set search_path to 'public'
as $$
  select regexp_replace(coalesce(p_texto, ''),
           'deposit[aá]ri[oa]s?\s*(judicia[il]s?)?\s*[:\-]?\s*(o\s+|a\s+)?(leiloeir[oa]|p[úu]blic[oa])', ' ', 'gi')
         ~* '(deposit[aá]ri|em poder d|com [oa] (executad|devedor|parte executada)|em m[ãa]os d|busca e apreens|n[ãa]o localizad)'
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
  -- Judicial sem prova de pátio e com o bem nas mãos de uma pessoa (depositário/executado): fora.
  elsif new.status_patio = 'nao_confirmado'
     and new.origem_venda = 'judicial'
     and public.veiculo_posse_com_pessoa(coalesce(new.titulo, '') || ' ' || coalesce(new.descricao, '')) then
    new.status_patio := 'indefinido';
    new.status_patio_motivo := 'judicial com o bem em poder de depositário/executado — precisa de retomada';
  end if;
  return new;
end $function$;

-- Acervo (aplicado em 06/12 como migração separada).
update public.veiculos_leilao set status_patio = status_patio
 where ativo and origem_venda = 'judicial' and status_patio = 'nao_confirmado'
   and public.veiculo_posse_com_pessoa(coalesce(titulo,'') || ' ' || coalesce(descricao,''));
