-- #371 (30/11): lotes ativos sem UF. A rede de segurança pelas UFs do leiloeiro (local_pela_uf_da_fonte)
-- só lia o ÚLTIMO trecho da URL. Na família LeilãoPro (/leilao/<slug-do-leilao>/lote_id/N) o último trecho é
-- o número do lote, e a cidade mora no slug do LEILÃO ("grande-leilao-de-terrenos-rurais-em-nova-santa-rita…").
-- E o IBGE grafa "Sant'Ana do Livramento"; os sites escrevem "SANTANA DO LIVRAMENTO".
-- Medido em seco (4.000 lotes ativos com cidade conhecida): 18 respostas mudam — 11 passam a acertar,
-- 2 deixam de acertar. Nos ativos sem UF resolve 5 (3 Nova Santa Rita/RS, 2 Sant'Ana do Livramento/RS).
-- Ler a URL INTEIRA foi testado e descartado: errava mais (1 em 22 respostas novas).
create or replace function public.local_pela_uf_da_fonte(p_titulo text, p_descricao text, p_url text, p_ufs text[], OUT cidade text, OUT uf text)
 returns record
 language plpgsql
 stable
 set search_path to 'public'
as $function$
declare
  ufs constant text := 'ac|al|ap|am|ba|ce|df|es|go|ma|mt|ms|mg|pa|pb|pr|pe|pi|rj|rn|rs|ro|rr|sc|sp|se|to';
  antes_proibido constant text := '\m(rua|r|av|avenida|travessa|tv|alameda|estrada|rodovia|praca|largo|loteamento|residencial|condominio|edificio|ed|jardim|jd|vila|vl|bairro|parque|conjunto|setor|upg|planta|riviera|profissional|senhora|senhor|santa|santo|sao|nova|novo|bom|boa|estado|gleba|fazenda|sitio|chacara|distrito|localidade|comarca|vara|foro|cri|cartorio|engenheiro|eng|doutor|dr|professor|prof|general|gal|coronel|cel|presidente|marechal|padre|jornalista|telegrafista|deputado|vereador|prefeito|governador|capitao|tenente|major|dom)\.?(\s+\S+){0,2}\s*$';
  stop constant text[] := array['quadra','registro','colina','colinas','central','paraiso','esperanca','bonito','prata','feliz','vitoria','campos','planalto','industrial','pedras','palmeira','palmeiras','ipiranga','progresso','alvorada','salvador','santana','pinheiro','pinheiros','cordeiro','olimpia','jardim','perdizes','centro','pontal','aurora','liberdade','uniao','tabocas'];
  txt text; mn record; pos int; q int; p int; antes text; depois text; ufd text; melhor_l int := 0; empate boolean := false;
begin
  if p_ufs is null or cardinality(p_ufs) = 0 or cardinality(p_ufs) > 4 then return; end if;
  txt := ' ' || public.sem_acento(coalesce(p_titulo, '') || ' | ' ||
         regexp_replace(coalesce((regexp_match(coalesce(p_url, ''), '/([^/?#]+)/?$'))[1], ''), '[-_]+', ' ', 'g') || ' | ' ||
         -- slug do LEILÃO na família LeilãoPro (sem o carimbo de data/hora do fim)
         regexp_replace(regexp_replace(coalesce((regexp_match(coalesce(p_url, ''), '/leilao/([^/?#]+)/lote_id/'))[1], ''), '-\d{2}-\d{2}-\d{4}.*$', ''), '[-_]+', ' ', 'g') || ' | ' ||
         left(coalesce(p_descricao, ''), 3000)) || ' ';
  txt := regexp_replace(txt, '\msant\s?ana do livramento\M', 'sant''ana do livramento', 'g');
  for mn in select m.nome, m.uf, m.nome_norm, length(m.nome_norm) l from public.municipio_norm m
             where m.uf = any(p_ufs) and length(m.nome_norm) >= 5 and not (m.nome_norm = any(stop))
               and strpos(txt, m.nome_norm) > 0
             order by length(m.nome_norm) desc loop
    exit when melhor_l > 0 and mn.l < melhor_l;
    pos := 0;
    loop
      q := strpos(substr(txt, pos + 1), mn.nome_norm);
      exit when q = 0;
      p := pos + q; pos := p;
      if substr(txt, p - 1, 1) ~ '[a-z0-9]' or substr(txt, p + mn.l, 1) ~ '[a-z0-9]' then continue; end if;
      antes := regexp_replace(substr(txt, greatest(1, p - 45), least(45, p - 1)), '^.*[,;:|()]', '');
      if antes ~ antes_proibido then continue; end if;
      depois := substr(txt, p + mn.l, 12);
      ufd := upper((regexp_match(depois, '^\s*(?:/|-|–|,|\()?\s*(' || ufs || ')\M'))[1]);
      if ufd is not null and ufd <> mn.uf then continue; end if;
      if melhor_l = 0 then cidade := mn.nome; uf := mn.uf; melhor_l := mn.l;
      elsif cidade is distinct from mn.nome or uf is distinct from mn.uf then empate := true; end if;
      exit;
    end loop;
  end loop;
  if empate then cidade := null; uf := null; end if;
end $function$;

-- Reaplica o gatilho (trg_zx_local_do_texto, before update) só nos ativos sem UF.
update public.imoveis_leilao set estado = estado
 where ativo and (estado is null or estado !~ '^[A-Z]{2}$')
   and fonte in ('MERCADOLEIL', 'SANTAYANA');
