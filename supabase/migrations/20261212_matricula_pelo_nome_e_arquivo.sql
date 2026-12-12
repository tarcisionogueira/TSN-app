-- MATRÍCULA PUBLICADA PELO LEILOEIRO E QUE A GENTE NÃO RECONHECIA (11/12, dono: "não pode ficar acontecendo essa
-- de mesmo leiloeiro disponibilizando a gente não ter o documento").
--
-- Inspeção de 11/12: 2 lotes de cada leiloeiro com lote ativo sem o selo de matrícula, página aberta pelo pg_net.
-- Quem PUBLICA a matrícula e mesmo assim ficava sem selo, e por quê:
--   • TURANI ("Documentos do lote") e HASTAPUBLICA ("arquivo"): PDF do cartório (marca d'água do ONR
--     "SOLICITADO POR … CPF/CNPJ"), 13 de 13 conferidos à mão. O nome genérico não dizia nada; na Hasta o link é
--     api/lotes/arquivo?arquivo=x.pdf&download=1, e doc_arquivo() recusava (a extensão vem no PARÂMETRO).
--   • ALFA: nome "Documento", arquivo "1._Matrícula_xxx.pdf" (URL codificada: matr%c3%adcula).
--   • Astavero (NELCI, OESTE, KROBEL): arquivo "matr_cula…pdf" (o acento vira "_").
--   • SUPORTE "Certidão de Ônus_Lote 02.pdf", RAFAELARIBEIRO "CERTIDÃO IMOBILIARIA", BRITES "RI n. 138.611",
--     SUPERBID/KRON "lote 1 - certidao 638435 - 375072 - t 31960" (código ARISP: T = transcrição, M = matrícula).
-- Os que NÃO publicam (ou só com login: MACHADORJ, WEBLEILOES, GRUPOLANCE, família leilaoeletronico com
-- dg-documento-alertlogin, TELESELIMA 403) ficam como estão: não há arquivo público para pegar.
--
-- O conserto fica no BANCO (vale para qualquer coletor, atual ou futuro) e nos leitores (commit do mesmo dia).

-- 1) NOME que diz matrícula: + certidão do imóvel/imobiliária/de ônus, "RI n. 123", código ARISP de certidão.
create or replace function public.nome_parece_matricula(p_nome text)
returns boolean language sql immutable set search_path = public as $$
  select (
      coalesce(p_nome, '') ~* 'matr|(^|[^a-z])mat([^a-z]|$)|inteiro.?teor|[oô]nus.?reais|(^|[^a-z])rgi([^a-z]|$)'
      or coalesce(p_nome, '') ~* '(^|[^a-z])ri\s*n[º°o.]?\s*\.?\s*\d'
      or (coalesce(p_nome, '') ~* 'certid[aã]o\s+(d[eo]\s+)?(im[oó]vel|imobili|[oô]nus)|certid[aã]o[\s_-]+(?=[0-9a-z]*[0-9])[0-9a-z]{5,}[\s_-]+[0-9a-z]{3,}'
          and coalesce(p_nome, '') !~* 'negativ|d[eé]bito|tribut|trabalh|fal[eê]ncia|protest|distribui|federal|municipal|estadual|fiscal')
    )
    and not (coalesce(p_nome, '') ~* 'edital' and coalesce(p_nome, '') !~* '(^|[^a-z])rgi([^a-z]|$)|matr')
$$;

-- 2) ANEXO que é matrícula pelo nome OU, quando o nome é genérico ("Documento", "arquivo"), pelo NOME DO ARQUIVO.
create or replace function public.anexo_parece_matricula(p_nome text, p_url text)
returns boolean language sql immutable set search_path = public as $$
  select case
    when public.nome_parece_matricula(n) then true
    when n ~* '^\s*(documentos?( do lote)?|arquivo|anexo|outros?|download|baixar|visualizar|ver|abrir|pdf)?\s*$' or n ~* '^https?://'
      then arq ~ '\.(pdf|docx?)$'
       and arq ~ 'matr|inteiro.?teor|certid.{0,12}(onus|%c3%b4nus|imovel|im%c3%b3vel|imobili)|(^|[^a-z])rgi([^a-z]|$)'
       and arq !~ 'avalia|venal|laudo|planilha|d%c3%a9bito|debito|edital|iptu|condom|penhora|decis'
    else false end
  from (select coalesce(p_nome, '') n,
               lower(regexp_replace(split_part(split_part(coalesce(p_url, ''), '?', 1), '#', 1), '^.*/', '')) arq) s
$$;

-- 3) ARQUIVO entregue por parâmetro (…/arquivo?arquivo=x.pdf&download=1) também é documento.
create or replace function public.doc_arquivo(url text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(url ~* '^https?://', false)
     and (url ~* '\.(pdf|docx?|odt|rtf)(\?|#|$)' or url ~* '/storage/v1/object/(sign|public)/'
          or url ~* '^https?://[^?#]+\?([^#]*&)?[a-z_]+=[^&#]*\.(pdf|docx?)(&|#|$)'
          or url ~* '^https?://api\.pestanaleiloes\.com\.br/sgl/v1/leiloes/\d+/(lotes/\d+/)?(edital|editallote|matricula|laudo|regulamento|anexos?|documentos?)/\d+/?(\?|#|$)'
          or url ~* '^https?://(www\.)?leje\.com\.br/docs\.php\?doc=\d+$');
$$;

-- 4) O selo passa a usar a regra do anexo (nome OU arquivo) e o que a leitura do CONTEÚDO já provou.
create or replace function public.calc_tem_matricula_doc(p_id uuid, p_link text, p_anexos jsonb, p_fonte text, p_estado text, p_fonte_id text)
returns boolean language sql stable set search_path = public as $$
  select
     (p_fonte ~* 'caixa|cef'
        and regexp_replace(coalesce(p_fonte_id,''), '\D', '', 'g') <> ''
        and length(trim(coalesce(p_estado,''))) = 2)
  or (public.doc_arquivo(p_link) and p_link !~* 'matricula\.asp')
  or exists (select 1 from jsonb_array_elements(coalesce(p_anexos, '[]'::jsonb)) x
              where jsonb_typeof(x) = 'object'
                and (x->>'tipo' ilike '%matricula%' or public.anexo_parece_matricula(x->>'nome', x->>'url'))
                and public.doc_arquivo(x->>'url'))
  or exists (select 1 from public.imovel_anexos a
              where a.imovel_id = p_id
                and (a.tipo ilike '%matricula%' or a.tipo_conteudo = 'matricula' or public.anexo_parece_matricula(a.nome, a.url))
                and (public.doc_arquivo(a.url) or a.storage_path is not null));
$$;

-- 5) O ANEXO ganha o tipo certo na gravação (BEFORE, antes do zzzz_set_tem_edital_doc): a tela, a cópia para o
--    nosso storage (captura-documentos) e o documental leem o TIPO. Também preenche link_matricula quando ele
--    está vazio ou não é arquivo (HASTA tinha 66 lotes com link_matricula = a página do lote).
--    TURANI e HASTAPUBLICA: o nome é genérico e o arquivo é hash — vale a forma da fonte (13/13 conferidos).
create or replace function public.trg_anexo_matricula_pelo_nome()
returns trigger language plpgsql set search_path = public as $$
declare
  v_novo jsonb := '[]'::jsonb;
  v_a jsonb;
  v_mudou boolean := false;
  v_url_mat text;
begin
  if new.anexos is null or jsonb_typeof(new.anexos) <> 'array' or jsonb_array_length(new.anexos) = 0 then
    return new;
  end if;
  for v_a in select x from jsonb_array_elements(new.anexos) x loop
    if jsonb_typeof(v_a) = 'object'
       and coalesce(v_a->>'tipo', '') !~* 'matric|edital|laudo|regras|proposta'
       and public.doc_arquivo(v_a->>'url')
       and (public.anexo_parece_matricula(v_a->>'nome', v_a->>'url')
            or (new.fonte = 'HASTAPUBLICA' and v_a->>'url' ~* '/api/lotes/arquivo\?' and coalesce(v_a->>'nome', '') ~* '^\s*arquivo\s*$')
            or (new.fonte = 'TURANI' and v_a->>'url' ~* '/uploads/lotes/' and coalesce(v_a->>'nome', '') ~* '^\s*documentos do lote\s*$')) then
      v_a := v_a || jsonb_build_object('tipo', 'matricula');
      if coalesce(v_a->>'nome', '') ~* '^\s*(documentos?( do lote)?|arquivo|anexo|outros?|download|baixar|visualizar|ver|abrir|pdf)?\s*$' then
        v_a := v_a || jsonb_build_object('nome', 'Matrícula');
      end if;
      v_url_mat := coalesce(v_url_mat, v_a->>'url');
      v_mudou := true;
    end if;
    v_novo := v_novo || jsonb_build_array(v_a);
  end loop;
  if v_mudou then
    new.anexos := v_novo;
    if v_url_mat is not null and (new.link_matricula is null or not public.doc_arquivo(new.link_matricula)) then
      new.link_matricula := v_url_mat;
    end if;
  end if;
  return new;
end;
$$;

create or replace trigger trg_anexo_matricula_pelo_nome
  before insert or update of anexos on public.imoveis_leilao
  for each row execute function public.trg_anexo_matricula_pelo_nome();

-- 6) A leitura do conteúdo ganhou a marca d'água do ONR (api/_doc-tipo.js): o que saiu 'indefinido' é relido.
update public.imovel_anexos set conteudo_lido_em = null, tipo_conteudo = null
 where tipo_conteudo in ('indefinido', 'sem_texto') and tipo = 'outro';

-- 7) VIGIA: o leiloeiro que entregava matrícula e parou. Compara a cobertura de hoje (fonte_metricas_hist,
--    gravada pelo monitor-fontes-cron) com a melhor dos últimos 30 dias. Queda de 10+ pontos com 10+ lotes
--    ativos = o site mudou o jeito de publicar ou o leitor quebrou (Renovar, 10/12: 23% → 13% num dia).
create or replace function public.matricula_cobertura_queda(p_pontos int default 10)
returns table(fonte text, ativos int, pct_hoje int, pct_melhor_30d int, dia_melhor date, queda int)
language sql stable set search_path = public as $$
  with ult as (
    select distinct on (h.fonte) h.fonte, h.dia, h.ativos, h.matricula
      from fonte_metricas_hist h where h.dia > current_date - 3 order by h.fonte, h.dia desc
  ), melhor as (
    select distinct on (h.fonte) h.fonte, h.dia, h.matricula
      from fonte_metricas_hist h where h.dia > current_date - 30 and h.ativos >= 10
     order by h.fonte, h.matricula desc nulls last, h.dia desc
  )
  select u.fonte, u.ativos, u.matricula, m.matricula, m.dia, m.matricula - u.matricula
    from ult u join melhor m using (fonte)
   where u.ativos >= 10 and m.matricula - u.matricula >= p_pontos
   order by m.matricula - u.matricula desc;
$$;

-- 8) BACKFILL (aplicado à parte, mesma data): toca os lotes ATIVOS cujo anexo o gatilho reclassifica ou que o selo
--    novo já reconhece. `anexos = anexos` dispara o gatilho e o zzzz_set_tem_edital_doc. ~300 lotes.
update public.imoveis_leilao i set anexos = i.anexos
 where i.ativo and not coalesce(i.tem_matricula_doc, false) and i.fonte !~* 'caixa|cef'
   and (public.calc_tem_matricula_doc(i.id, i.link_matricula, i.anexos, i.fonte, i.estado, i.fonte_id)
        or exists (select 1 from jsonb_array_elements(coalesce(i.anexos, '[]'::jsonb)) a
                    where jsonb_typeof(a) = 'object' and public.doc_arquivo(a->>'url')
                      and coalesce(a->>'tipo', '') !~* 'matric|edital|laudo|regras|proposta'
                      and ((i.fonte = 'HASTAPUBLICA' and a->>'url' ~* '/api/lotes/arquivo\?' and coalesce(a->>'nome', '') ~* '^\s*arquivo\s*$')
                        or (i.fonte = 'TURANI' and a->>'url' ~* '/uploads/lotes/' and coalesce(a->>'nome', '') ~* '^\s*documentos do lote\s*$'))));
