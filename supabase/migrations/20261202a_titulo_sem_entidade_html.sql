-- 02/12 (#371): título com entidade HTML crua não casa com o município do IBGE.
-- GLOBOLEILOES grava "SE - Itaporanga d&#x27;Ajuda | Terreno …": o gatilho trg_zx_local_do_texto procura a cidade no
-- texto, não acha "Itaporanga d'Ajuda" e o lote fica sem cidade (5 lotes ativos em 02/12) — e o cliente lê o "&#x27;"
-- na tela. GOLDLEILOES ("Sant&#039;Anna") e RJLEILOES ("D&#039;ALIANCA") têm o mesmo sintoma no título.
--
-- 1) limpar_html_texto decodificava &#NNN; mas não a forma HEXADECIMAL (&#x27;) — vale também para a descrição.
-- 2) trg_a_titulo_sem_entidade: limpa o título ANTES dos gatilhos que o leem (cidade, tipo, fração, bem móvel — todos
--    com nome posterior na ordem alfabética). Diferente do trg_a_descricao_sem_html, NÃO pula quando o título chega
--    igual ao anterior: a coleta reenvia o título cru todo dia, e é essa regravação que corrige o acervo existente sem
--    UPDATE manual. Só age quando há entidade no texto (custo zero no resto).

create or replace function public.limpar_html_texto(t text)
 returns text
 language plpgsql
 immutable
 set search_path to 'public'
as $function$
declare r text := t; m text[]; v int;
begin
  if r is null or r !~* '<\s*/?\s*(br|p|b|strong|i|em|div|span|u|li|ul|ol|font|table|tbody|thead|tr|td|th|h[1-6])\y[^>]*>|&(nbsp|amp|quot|apos|lt|gt|#\d+|#x[0-9a-f]+);' then
    return r;
  end if;
  r := regexp_replace(r, '<\s*/?\s*br\s*/?\s*>', E'\n', 'gi');
  r := regexp_replace(r, '<\s*/\s*(p|div|li|tr|h[1-6])\s*>', E'\n', 'gi');
  r := regexp_replace(r, '<\s*/?\s*(p|b|strong|i|em|div|span|u|li|ul|ol|font|table|tbody|thead|tr|td|th|h[1-6])\y[^>]*>', '', 'gi');
  r := replace(replace(replace(replace(replace(replace(r, '&nbsp;', ' '), '&quot;', '"'), '&apos;', ''''), '&lt;', '<'), '&gt;', '>'), '&amp;', '&');
  loop
    m := regexp_match(r, '&#(\d{2,5});');
    exit when m is null;
    r := replace(r, '&#' || m[1] || ';', chr(m[1]::int));
  end loop;
  -- 02/12: forma hexadecimal (&#x27; = apóstrofo). Fora da faixa de code point vira vazio em vez de lançar.
  loop
    m := regexp_match(r, '&#[xX]([0-9a-fA-F]{1,6});');
    exit when m is null;
    v := ('x' || lpad(m[1], 8, '0'))::bit(32)::int;
    r := regexp_replace(r, '&#[xX]' || m[1] || ';', case when v between 1 and 1114111 then chr(v) else '' end, 'g');
  end loop;
  r := regexp_replace(r, '[ \t]+', ' ', 'g');
  r := regexp_replace(r, E' *\n *', E'\n', 'g');
  r := regexp_replace(r, E'\n{3,}', E'\n\n', 'g');
  return btrim(r, E' \n');
end $function$;

create or replace function public.trg_titulo_sem_entidade()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if new.titulo ~* '&(#\d+|#x[0-9a-f]+|nbsp|amp|quot|apos|lt|gt);' then
    -- Título é uma linha: quebra que viesse de <br> vira espaço.
    new.titulo := regexp_replace(public.limpar_html_texto(new.titulo), '\s*\n\s*', ' ', 'g');
  end if;
  return new;
end $function$;

create trigger trg_a_titulo_sem_entidade
  before insert or update of titulo on public.imoveis_leilao
  for each row execute function public.trg_titulo_sem_entidade();

-- 3) local_do_texto: "UF - Cidade | …" no COMEÇO do título (GLOBOLEILOES: "SE - Itaporanga d'Ajuda | Terreno …").
--    Os padrões de antes procuram "Cidade/UF", "Cidade - UF" ou "em <cidade>" — a ordem invertida nunca casava, e
--    mesmo com o título já decodificado o lote ficava sem cidade. Casamento exato no IBGE (nome E UF), só no título.
--    Resto da função idêntico ao corpo em produção em 02/12.
create or replace function public.local_do_texto(p_titulo text, p_descricao text, p_url text, out cidade text, out uf text, out via text)
 returns record
 language plpgsql
 stable
 set search_path to 'public'
as $function$
declare
  ufs constant text := 'ac|al|ap|am|ba|ce|df|es|go|ma|mt|ms|mg|pa|pb|pr|pe|pi|rj|rn|rs|ro|rr|sc|sp|se|to';
  ufs_palavra constant text[] := array['se','pe','ma','es','to','am','al','ce','ac','ap','pa'];
  antes_proibido constant text := '^(vila|vl|jardim|jd|bairro|parque|pq|conjunto|residencial|loteamento|condominio|edificio|ed|rua|r|av|avenida|travessa|tv|praca|alameda|estrada|rodovia|distrito|localidade|setor|nucleo|chacara|sitio|fazenda)$';
  textos text[]; nomes text[] := array['titulo','slug','descricao'];
  x text; m text[]; pal text[]; n int; i int; c text; achou_c text; achou_uf text; k int;
begin
  textos := array[
    public.sem_acento(coalesce(p_titulo, '')),
    regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
      public.sem_acento(coalesce((regexp_match(coalesce(p_url, ''), '/(?:leilao|lote|eventos/leilao/[^/]+/lote/\d+)/([^/?#]+)'))[1], '')),
      '-\d{2}-\d{2}-\d{4}.*$', ''), '[-_]+', ' ', 'g'),
      '\mpoa\M', 'porto alegre rs', 'g'),
      '\msanta catarina\M', 'sc', 'g'), '\mrio grande do sul\M', 'rs', 'g'),
      '\mminas gerais\M', 'mg', 'g'), '\mmato grosso do sul\M', 'ms', 'g'),
    regexp_replace(public.sem_acento(left(coalesce(p_descricao, ''), 3000)), '\mcnpj\M.{0,250}', ' ', 'g')
  ];
  -- 02/12: "UF - Cidade | …" / "UF - Cidade - …" no começo do título.
  m := regexp_match(textos[1], '^\s*(' || ufs || ')\s*[-–]\s*([a-z][a-z''.]*(?:\s+[a-z''.]+){0,5}?)\s*(?:\||[-–]|$)');
  if m is not null then
    select mn.nome into achou_c from public.municipio_norm mn where mn.nome_norm = trim(m[2]) and mn.uf = upper(m[1]);
    if found then cidade := achou_c; uf := upper(m[1]); via := 'uf_cidade_titulo'; return; end if;
    achou_c := null;
  end if;
  for k in 1..3 loop
    x := regexp_replace(textos[k], '\m(comarca|vara|tribunal|foro|juizo|cri|ori|ci|circunscricao|cartorio|oficio|registro de imoveis|distrito judiciario|leiloeir[oa])\M[^/,;]{0,40}?(/|,|-|–|\()\s*(' || ufs || ')\M', ' ', 'g');
    achou_c := null; achou_uf := null;
    for m in select regexp_matches(x, '([a-z][a-z''.]*(?:\s+[a-z''.]+){0,5}?)\s*(/{1,2}|,|\s[-–]\s?|[-–]|\(|\s)\s*(' || ufs || ')\M', 'g') loop
      if m[2] ~ '^\s$' and m[3] = any(ufs_palavra) then continue; end if;
      pal := regexp_split_to_array(trim(m[1]), '\s+'); n := array_length(pal, 1);
      for i in 1..n loop
        if i > 1 and pal[i - 1] ~ antes_proibido then exit; end if;
        c := array_to_string(pal[i:n], ' ');
        c := regexp_replace(c, '^((de|do|da|dos|das|e|em|no|na|nos|nas)\s+)+', '');
        select mn.nome into achou_c from public.municipio_norm mn where mn.nome_norm = c and mn.uf = upper(m[3]);
        if found then achou_uf := upper(m[3]); exit; end if;
      end loop;
      if achou_uf is not null then cidade := achou_c; uf := achou_uf; via := 'uf_explicita_' || nomes[k]; end if;
      achou_uf := null;
    end loop;
    if uf is not null then return; end if;
  end loop;
  for k in 1..2 loop
    for m in select regexp_matches(textos[k], '(?:^|\s)((?:\S+\s+){0,3})(em|cidade de|municipio de|de)\s+([a-z][a-z''.]*(?:\s+[a-z''.]+){0,4})', 'g') loop
      if m[1] ~ '\m(rua|r|av|avenida|travessa|tv|alameda|estrada|rodovia|praca|edificio|ed|residencial|condominio|loteamento|bairro|vila|jardim|parque|distrito|localidade|comarca|vara|foro|cri)\M' then continue; end if;
      pal := regexp_split_to_array(trim(m[3]), '\s+'); n := array_length(pal, 1);
      for i in reverse n..1 loop
        c := array_to_string(pal[1:i], ' ');
        select min(mn.nome), min(mn.uf) into achou_c, achou_uf from public.municipio_norm mn where mn.nome_norm = c having count(*) = 1;
        if achou_uf is not null then cidade := achou_c; uf := achou_uf; via := 'cidade_unica_' || nomes[k]; return; end if;
      end loop;
    end loop;
  end loop;
end $function$;
