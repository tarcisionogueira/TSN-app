-- 27/12 (dono, "Sim"): correções que saíram da auditoria de regras de negócio.
-- (1) As duas funções passam a citar a regra que aplicam (a auditoria procura o nome da chave no corpo).
-- (2) Veículo SEM origem identificada cujo texto diz que está com depositário/executado sai da busca e dos e-mails. A trava de
--     06/12 só valia para 'judicial'. Aqui NÃO entram "não localizado" e "busca e apreensão": em 5 de 13 casos medidos era o número
--     do motor (MJ Leilões) ou uma apreensão já cumprida.
-- (3) 'confirmado' cujo depositário é o próprio executado/devedor/proprietário também sai. "Apreendido" solto no texto (anotação do
--     Detran) bastava para confirmar o pátio.
-- (4) A regra do lembrete passa a dizer a exceção de 1h30, que já existia na função.

-- Depositário leiloeiro ou público é depósito oficial, não pessoa.
create or replace function public.veiculo_com_depositario_pessoa(p_texto text)
returns boolean
language sql
immutable
set search_path to 'public'
as $$
  select regexp_replace(coalesce(p_texto, ''),
           'deposit[aá]ri[oa]s?\s*(judicia[il]s?)?\s*[:\-]?\s*(o\s+|a\s+)?(leiloeir[oa]|p[úu]blic[oa])', ' ', 'gi')
         ~* '(deposit[aá]ri|em poder d|com [oa] (executad|devedor|parte executada)|em m[ãa]os d)'
$$;

create or replace function public.veiculo_depositario_e_o_devedor(p_texto text)
returns boolean
language sql
immutable
set search_path to 'public'
as $$
  select coalesce(p_texto, '') ~* '(deposit[aá]ri[oa]s?(\s+(fiel|judicial))?\s*[:/\-]?\s*([oa]\s+)?(pr[óo]pri[oa]\s+)?(executad|devedor|propriet[aá]ri)|nomead[oa]s?\s+(como\s+)?(fiel\s+)?deposit[aá]ri[oa]\s+([oa]\s+)?(pr[óo]pri[oa]\s+)?(executad|devedor)|(executad|devedor)[oa]?\s+(foi\s+)?nomead[oa]\s+(como\s+)?(fiel\s+)?deposit[aá]ri)'
$$;

-- Regra: veiculo.localizacao_com_aviso
create or replace function public.trg_veiculo_origem_venda()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_texto text := coalesce(new.titulo, '') || ' ' || coalesce(new.descricao, '');
begin
  -- Aplica a regra de negócio veiculo.localizacao_com_aviso (coluna exibir_com_aviso, no fim).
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
  elsif new.status_patio = 'nao_confirmado'
     and new.origem_venda = 'nao_identificado'
     and public.veiculo_com_depositario_pessoa(v_texto) then
    new.status_patio := 'indefinido';
    new.status_patio_motivo := 'texto diz que o bem está com depositário/executado — precisa de retomada';
  elsif new.status_patio = 'confirmado'
     and public.veiculo_depositario_e_o_devedor(v_texto) then
    new.status_patio := 'indefinido';
    new.status_patio_motivo := 'o depositário é o próprio executado/proprietário — precisa de retomada';
  end if;
  new.exibir_com_aviso := coalesce(new.status_patio, 'indefinido') = 'indefinido'
    and coalesce(new.status_patio_motivo, '') not like '%precisa de retomada%'
    and not public.veiculo_posse_com_pessoa(v_texto)
    and v_texto !~* 'posse d[oa]s? (executad|devedor|r[ée]u)'
    and not public.lote_nao_e_veiculo(new.titulo)
    and exists (select 1 from public.veiculo_fonte_com_aviso f where f.fonte in (new.fonte, '*'));
  return new;
end $function$;

create or replace function public.agenda_lembretes_pegar(p_telefones text[] default null::text[])
 returns setof agenda_avaliacao
 language plpgsql
 set search_path to 'public'
as $function$
begin
  -- Aplica a regra de negócio agenda.lembrete_para_todos (o aviso de 1 hora antes; o de 24 h é pedirConfirmacoes, api/_wa-agenda.js).
  perform public.agenda_exige_servidor();
  return query
    update public.agenda_avaliacao a set lembrete_em = now(), lembrete_status = 'enviando'
     where a.estado in ('provisoria', 'confirmada') and a.lembrete_em is null
       and a.inicio > now() + interval '5 minutes' and a.inicio <= now() + interval '61 minutes'
       and a.reservado_em < a.inicio - interval '90 minutes'
       and (p_telefones is null or public.agenda_chave_telefone(a.telefone) in (select public.agenda_chave_telefone(t) from unnest(p_telefones) t))
    returning a.*;
end $function$;

update public.regra_negocio
   set descricao = descricao || ' Quem marca com menos de 1h30 de antecedência não recebe o lembrete de 1 hora: acabou de marcar.',
       valor = valor || '{"antecedencia_minima_minutos": 90}'::jsonb
 where chave = 'agenda.lembrete_para_todos' and descricao not like '%1h30%';

-- Acervo: o gatilho reclassifica.
update public.veiculos_leilao set status_patio = status_patio
 where ativo
   and ((status_patio = 'nao_confirmado' and origem_venda = 'nao_identificado'
         and public.veiculo_com_depositario_pessoa(coalesce(titulo,'') || ' ' || coalesce(descricao,'')))
     or (status_patio = 'confirmado'
         and public.veiculo_depositario_e_o_devedor(coalesce(titulo,'') || ' ' || coalesce(descricao,''))));

-- Depositário com endereço de apartamento e nenhum sinal de pátio no texto (LJUD, conferido um a um em 27/12).
update public.veiculos_leilao
   set status_patio = 'indefinido', status_patio_motivo = 'depositário em endereço residencial, sem sinal de pátio — precisa de retomada'
 where ativo and fonte = 'LJUD' and status_patio = 'confirmado'
   and descricao ~* 'DEPOSIT[ÁA]RIO:\s*Rua [^.]{0,60}Apto';
