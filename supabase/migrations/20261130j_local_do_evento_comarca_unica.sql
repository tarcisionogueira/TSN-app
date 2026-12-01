-- #371 (30/11): evento de foro SEM a sigla do estado no slug ("tribunal-de-justica-comarca-de-cuiaba", Kleiber) ficava
-- sem UF. Quando o nome depois de "comarca de" é um município que existe numa UF SÓ (Cuiabá → MT), a UF do foro sai dele —
-- a mesma decisão que a função já toma quando o slug traz a sigla (uf_foro_evento): UF sim, cidade não (o foro não é o bem).
-- Medido no acervo (todos os lotes com "comarca" no slug do evento): onde a UF gravada diverge da comarca, a gravada é que
-- estava errada (Melgaço/PA = "Rua Barão de Melgaço"; Santa Tereza/RS = "bairro Santa Tereza", ambos em Cuiabá).
create or replace function public.local_do_evento(p_url text, OUT cidade text, OUT uf text, OUT via text)
 returns record
 language plpgsql
 stable
 set search_path to 'public'
as $function$
declare
  ufs constant text := 'ac|al|ap|am|ba|ce|df|es|go|ma|mt|ms|mg|pa|pb|pr|pe|pi|rj|rn|rs|ro|rr|sc|sp|se|to';
  ufs_palavra constant text[] := array['se','pe','ma','es','to','am','al','ce','ac','ap','pa'];
  ev text; foro boolean; m text[]; pal text[]; n int; i int; j int; c text; ac text; au text; ult text; com text;
begin
  ev := (regexp_match(coalesce(p_url, ''), '/eventos/leilao/([^/?#]+)'))[1];
  if ev is null then return; end if;
  ev := regexp_replace(ev, '%[0-9a-fA-F]{2}', ' ', 'g');
  ev := public.sem_acento(ev);
  ev := regexp_replace(ev, '-\d{2}-\d{2}-\d{4}.*$', '');
  ev := trim(regexp_replace(ev, '[-_\s]+', ' ', 'g'));
  ev := regexp_replace(ev, '\mpoa\M', 'porto alegre rs', 'g');
  ev := regexp_replace(ev, '\mgov\M', 'governador', 'g');
  ev := regexp_replace(ev, '\mbh\M', 'belo horizonte mg', 'g');
  ev := regexp_replace(ev, '\mestado d[eo]s? (sao paulo|rio de janeiro|minas gerais|espirito santo|parana|santa catarina|rio grande do sul|goias|bahia|pernambuco|ceara|para|amazonas|mato grosso do sul|mato grosso)\M', '\1 estado', 'g');
  ev := regexp_replace(ev, '\mmato grosso do sul\M', 'ms', 'g');
  ev := regexp_replace(ev, '\mmato grosso\M', 'mt', 'g');
  ev := regexp_replace(ev, '\mrio grande do sul\M', 'rs', 'g');
  ev := regexp_replace(ev, '\msanta catarina\M', 'sc', 'g');
  ev := regexp_replace(ev, '\mminas gerais\M', 'mg', 'g');
  ev := regexp_replace(ev, '\mespirito santo\M', 'es', 'g');
  ev := regexp_replace(ev, '\m(sao paulo|rio de janeiro|parana|goias|bahia|pernambuco|ceara|amazonas) estado\M', 'estado', 'g');
  foro := ev ~ '\m(comarca|tribunal|trt|tjsp|tj|vara|varas|foro|forum|juizo|juizado|justica|judicial|judiciais|cri|ri|cartorio|oficio)\M';
  ult := (regexp_match(ev, '(\S+)$'))[1];
  for m in select regexp_matches(ev, '([a-z][a-z'']*(?:\s+[a-z'']+){0,5}?)\s+(' || ufs || ')\M', 'g') loop
    if m[2] = any(ufs_palavra) and not ev ~ ('\m' || m[2] || '$') then continue; end if;
    pal := regexp_split_to_array(trim(m[1]), '\s+'); n := array_length(pal, 1);
    for i in 1..n loop
      ac := null;
      c := regexp_replace(array_to_string(pal[i:n], ' '), '^((de|do|da|dos|das|e|em|no|na|nos|nas)\s+)+', '');
      select mn.nome into ac from public.municipio_norm mn where mn.nome_norm = c and mn.uf = upper(m[2]);
      if found and c in ('sao paulo', 'rio de janeiro') and i > 1 then
        for j in greatest(1, i - 3)..(i - 1) loop
          select mn.nome into au from public.municipio_norm mn where mn.nome_norm = array_to_string(pal[j:i-1], ' ') and mn.uf = upper(m[2]);
          if au is not null then ac := au; exit; end if;
        end loop;
        au := null;
      end if;
      if ac is not null then
        uf := upper(m[2]); cidade := case when foro then null else ac end;
        via := case when foro then 'uf_foro_evento' else 'uf_explicita_evento' end;
        return;
      end if;
    end loop;
  end loop;
  if foro and ult ~ ('^(' || ufs || ')$') then uf := upper(ult); via := 'uf_foro_evento_fim'; return; end if;
  -- 30/11: "comarca de <município de UF única>" sem sigla — o maior trecho (até 4 palavras) que casa.
  com := (regexp_match(ev, '\mcomarca d[aeo]s? ([a-z''][a-z'' ]*)$'))[1];
  if com is null then com := (regexp_match(ev, '\mcomarca d[aeo]s? ([a-z''][a-z'' ]*)'))[1]; end if;
  if com is not null then
    pal := regexp_split_to_array(trim(com), '\s+'); n := least(array_length(pal, 1), 4);
    for i in reverse n..1 loop
      au := null;
      select min(mn.uf) into au from public.municipio_norm mn where mn.nome_norm = array_to_string(pal[1:i], ' ') having count(*) = 1;
      if au is not null then uf := au; via := 'uf_comarca_unica'; return; end if;
    end loop;
  end if;
end $function$;

-- Os 2 lotes ATIVOS da comarca de Cuiabá gravados como Santa Tereza/RS (bairro). Zera o par errado e deixa o gatilho
-- (trg_zx_local_do_texto, before update) recalcular — o coletor também foi corrigido (scripts/lib/cidade-slug-lote.mjs).
update public.imoveis_leilao set estado = null, cidade = null
 where ativo and estado = 'RS' and cidade = 'Santa Tereza'
   and url_lote ~ '^https://kleiberleiloes\.com\.br/eventos/leilao/tribunal-de-justica-comarca-de-cuiaba/';

-- Reaplica o gatilho nos ativos sem UF com evento de comarca.
update public.imoveis_leilao set estado = estado
 where ativo and (estado is null or estado !~ '^[A-Z]{2}$') and url_lote ~ '/eventos/leilao/[^/]*comarca';
