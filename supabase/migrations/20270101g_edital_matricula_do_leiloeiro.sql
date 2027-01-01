-- O REGISTRO DO LEILOEIRO NÃO É A MATRÍCULA DO IMÓVEL (01/01/2027)
--
-- "Matrícula 680 – JUCEPAR" é o registro da leiloeira na Junta. O parser lia como matrícula do imóvel, e a
-- deduplicação juntava na MESMA página todo edital daquele leiloeiro no estado. Um lote rural de R$ 2,6 mi ficou
-- preso na página de um Kia Mohave.
--
-- Três mudanças:
-- 1. Antes de promover, número que o texto mostra como registro do leiloeiro é limpo do edital.
-- 2. Matrícula igual só liga se a cidade também for igual, ou a avaliação bater (até 10%): o número se repete
--    entre cartórios.
-- 3. Lote que o leiloeiro já anuncia (mesma cidade, mesma avaliação ao centavo, mesma data de 1ª praça, candidato
--    único) recebe o edital em vez de virar página repetida.

create or replace function public.edital_matricula_e_registro(p_texto text, p_matricula text)
returns boolean language sql immutable set search_path to 'public' as $f$
  with n as (
    select regexp_replace(coalesce(p_texto, ''), '(<[^>]+>|&nbsp;|\s+)', ' ', 'g') x,
           regexp_replace(coalesce(p_matricula, ''), '\D', '', 'g') dig),
  k as (select x, dig, regexp_replace(dig, '(\d)(?=(\d{3})+$)', '\1[.-]?', 'g') m from n)
  select case when dig = '' or length(dig) > 5 then false else
         -- "Matrícula 680 – JUCEPAR", "Matrícula 606/98 (JUCEPAR)", "matrícula nº 441 na JUCEMG"
         x ~* ('matr[íi]cula\s*(n[ºo.°]*\s*)?' || m || '(/\d+|-?[a-z]\M)?[^a-z0-9]{0,8}((na|da|perante a|junto [àa]) )?\(?juce')
         -- "JUCEPAR sob matrícula 680"
      or x ~* ('juce[a-z]{1,4}[^a-z0-9]{0,4}((sob|com)( o| a)? )?matr[íi]cula\s*(n[ºo.°]*\s*)?' || m || '\M')
         -- "Leiloeiro Oficial – Matrícula 13.246-L"
      or x ~* ('leiloeir[oa]( p[úu]blic[oa])?( oficial)?[^a-z0-9]{0,8}matr[íi]cula\s*(n[ºo.°]*\s*)?' || m || '(-?[a-z])?\M') end
    from k
$f$;

do $mig$
declare d text; n text;
begin
  d := pg_get_functiondef('public.editais_promover_pendentes(integer)'::regprocedure);
  if position('edital_matricula_e_registro' in d) = 0 then
    n := replace(d, 'v_avaliados := v_avaliados + 1;', 'v_avaliados := v_avaliados + 1;
    if public.edital_matricula_e_registro(coalesce(nullif(e.payload->>''texto'', ''''), e.texto_integral), e.imovel_matricula) then
      update editais_leilao set imovel_matricula = null where id = e.id;
      e.imovel_matricula := null;
    end if;');
    if n = d then raise exception 'âncora não encontrada em editais_promover_pendentes'; end if;
    execute n;
  end if;

  d := pg_get_functiondef('public.editais_dedup_candidato(uuid)'::regprocedure);
  if position('mesma_avaliacao_e_data' in d) = 0 then
    n := replace(d, 'where ativo and estado = e.imovel_uf and numero_matricula is not null',
      'where ativo and estado = e.imovel_uf and numero_matricula is not null
         and (e.imovel_cidade is null or cidade_norm = public.norm_cidade(e.imovel_cidade)
              or abs(valor_avaliacao - e.valor_avaliacao) <= 0.1 * greatest(valor_avaliacao, e.valor_avaliacao))');
    if n = d then raise exception 'âncora da matrícula não encontrada em editais_dedup_candidato'; end if;
    d := n;
    n := replace(d, 'if e.imovel_cidade is not null then', 'if e.imovel_cidade is not null and e.valor_avaliacao > 0 and e.praca1 is not null then
    select min(i.id::text)::uuid as id, count(*) as qtd into cand from imoveis_leilao i
     where i.ativo and i.fonte <> ''EDITAL_DJEN'' and i.estado = e.imovel_uf
       and i.cidade_norm = public.norm_cidade(e.imovel_cidade)
       and i.valor_avaliacao = e.valor_avaliacao
       and public.data_leilao_para_date(i.data_leilao) = e.praca1
       and (e.imovel_matricula is null or i.numero_matricula is null
            or regexp_replace(i.numero_matricula, ''\D'', '''', ''g'') = regexp_replace(e.imovel_matricula, ''\D'', '''', ''g''));
    if cand.qtd = 1 then
      return jsonb_build_object(''imovel_id'', cand.id, ''confianca'', ''forte'', ''motivo'', ''mesma_avaliacao_e_data'');
    end if;
  end if;

  if e.imovel_cidade is not null then');
    if n = d then raise exception 'âncora da cidade não encontrada em editais_dedup_candidato'; end if;
    execute n;
  end if;
end $mig$;
