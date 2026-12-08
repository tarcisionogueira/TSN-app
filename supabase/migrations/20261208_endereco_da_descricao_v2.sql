-- ENDEREÇO E BAIRRO DA DESCRIÇÃO, v2 (08/12) — o lote que o assessorado não achou.
--
-- Caso: o lote LJUD 229076 (Apto. 54, Av. Oswaldo Aranha, 522, Bom Fim, Porto Alegre) estava ativo, mas sem
-- bairro e sem endereço. Assim ele sumia de quem filtra por bairro, e o mapa o punha no centro da cidade. A descrição dizia
-- tudo ("…5º pavimento, de fundos, do Edifício Jane, Avenida Oswaldo Aranha, nº 522, Bom Fim, Porto Alegre/RS").
-- No LJUD eram 1.180 de 1.416 ativos (83%) sem bairro/endereço; no acervo, 10.461 ativos sem endereço.
--
-- A v1 (chamada pelo gatilho preservar_e_derivar_endereco em TODA fonte) achava o endereço e o DESCARTAVA:
--  1. a trava contra rua vizinha ("faz fundos com…") disparava com "de fundos"/"de frente", que é a POSIÇÃO do
--     apartamento no prédio. Agora só confrontação de verdade: "aos/pelos/faz fundos", "lado direito/esquerdo",
--     "frente para", "confronta", "esquina".
--  2. exigia número: recusava "S/N", "nº 124 - A", "11-05" (Bauru), "nº 1.881" e endereço sem número.
--  3. recusava bairro com barra ("Bairro Hípica / Altos de Santa Rita").
--  4. recusava quando a cidade vinha com preposição ("em Içara", "Município de Catanduva", "na cidade de Gramado").
--  5. não conhecia a ficha da Caixa repetida por agregadores ("RUA X N. 343 Apto. 103, …, B. MARAPICU (8444…). Nova Iguaçu/RJ").
-- Medido em seco antes de aplicar (forma nº 10): a v1 devolvia 0 dos 10.461; ver o HANDOFF de 08/12 para os números da v2.
--
-- Mesmo contrato da v1: text[] = {endereco, bairro}; bairro pode vir NULL (endereço sem bairro confiável).

create or replace function public.endereco_da_descricao(p_desc text, p_cidade text)
 returns text[]
 language plpgsql
 immutable
 set search_path to 'public', 'pg_temp'
as $function$
declare
  t text := regexp_replace(coalesce(p_desc, ''), '\s+', ' ', 'g');
  acento constant text := 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ';
  sem    constant text := 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC';
  cid text := lower(translate(btrim(coalesce(p_cidade, '')), acento, sem));
  g text[]; rua text; num text; bai text; cidtxt text; antes text;
begin
  if t = '' or cid = '' then return null; end if;

  -- (A) ficha da Caixa: "RUA X N. 343 Apto. 103, BL 04, B. VARGEM PEQUENA (8787719300359). Rio de Janeiro/RJ"
  g := regexp_match(t, '((?:RUA|AVENIDA|AV|TRAVESSA|ESTRADA|ALAMEDA|PRACA|PRAÇA|RODOVIA|LARGO)\s+[^,]{2,70}?)\s+N\.\s*(\d{1,5}|S/?N)\y[^;]{0,120}?,\s*B\.\s+([^(,.;]{2,50}?)\s*\(\d{6,}\)\.?\s*([^,;/]{2,60}?)\s*/\s*([A-Z]{2})\y');
  if g is not null and lower(translate(btrim(g[4]), acento, sem)) = cid then
    rua := initcap(lower(btrim(g[1])));
    return array[left(rua || case when g[2] ~ '^\d' then ', ' || g[2] else '' end, 150), left(initcap(lower(btrim(g[3]))), 80)];
  end if;

  -- (B) texto corrido: "<Logradouro> <nome>[, nº <n>], <bairro>, <cidade>/<UF>"
  g := regexp_match(t,
    '((?:Rua|R\.|Avenida|Av\.|Travessa|Estrada|Alameda|Pra[çc]a|Rodovia|Largo|Rod\.)\s+[^,;:()]{3,70}?)'
    || '(?:,\s*((?:n[º°o.]*\s*)?\d[\d.]{0,6}(?:\s*-\s*[A-Za-z0-9]{1,3})?|s/?\s?n[º°o]?))?'
    || '\s*,\s*((?:[^,;/]|\s/\s){2,60}?)'
    || '\s*,\s*([^,;/]{2,60}?)\s*/\s*([A-Z]{2})\y', 'i');
  if g is null then return null; end if;

  antes := right(left(t, strpos(t, g[1]) - 1), 60);
  if antes ~* '(confront|limit|divis|lado\s+(direito|esquerdo)|(aos|nos|pelos|pelo|com\s+os|faz)\s+fundos|frente\s+para|faz\s+frente|esquina|leiloeir|escrit[óo]rio|audit[óo]rio|f[óo]rum|\ysede\y)' then
    return null;
  end if;

  -- cidade: a do lote, aceitando "em X", "de X", "na cidade de X", "Município de X"
  cidtxt := lower(translate(btrim(g[4]), acento, sem));
  if cidtxt <> cid and cidtxt !~ ('(^|\s)(em|de|na|no)\s+' || regexp_replace(cid, '([.^$*+?()\[\]{}|\\])', '\\\1', 'g') || '$') then
    return null;
  end if;

  rua := btrim(g[1]);
  num := btrim(coalesce(g[2], ''));
  bai := btrim(g[3]);

  -- número escrito DENTRO do nome da rua ("Rua Espírito Santo N°467", "Avenida Marcelino Pires n.º 3600")
  if num = '' and rua ~* '\s(n[º°o.]*\s*|n\.\s*º\s*)(\d[\d.]{0,6})$' then
    num := (regexp_match(rua, '(\d[\d.]{0,6})$'))[1];
    rua := btrim(regexp_replace(rua, '\s(n[º°o.]*\s*|n\.\s*º\s*)\d[\d.]{0,6}$', '', 'i'));
  end if;

  -- o segmento do "bairro" que é na verdade o número: "nº 1.881" / "792" / "n. 11 - Jardim X" / "499 - JARDIM GLÓRIA"
  if bai ~* '^(n[º°o.]*\s*)?\d' then
    if num = '' then num := (regexp_match(bai, '(\d[\d.]{0,6}(?:-\d{1,3})?)'))[1]; end if;
    bai := case when bai ~ '\s-\s' then btrim(regexp_replace(bai, '^[^-]*-\s*', '')) else null end;
  end if;

  if bai is not null then
    bai := btrim(regexp_replace(bai, '^(?:(?:no|na|em)\s+)?(?:bairro\s*:?\s*|b\.\s*)?', '', 'i'));
    bai := btrim(bai, ' "''“”');
    if bai = '' or length(bai) < 2
       or bai ~* '^(esquina|quadra|qd\y|lote|lt\y|apto|apartamento|bl\y|bloco|parte|cs\y|casa\y|pav|sala\y|loja\y|andar|f[óo]rum|matr[íi]cula|cri\y|proc)'
       or bai ~ '\d{4,}'
       -- frase, não nome: "do loteamento denominado…", "localizado no distrito de…", "Bairrro ou Praia…"
       or bai ~ '^[a-zà-ú]' or bai ~* '^(bairr|localidade\s+de)' then
      bai := null;
    end if;
  end if;

  num := regexp_replace(num, '^n[º°o.]*\s*', '', 'i');
  if num ~* '^s/?\s?n' then num := 's/n'; end if;

  -- rua em CAIXA ALTA vira título; nome genérico sozinho não é endereço
  if rua = upper(rua) then rua := initcap(lower(rua)); end if;
  if bai is not null and bai = upper(bai) then bai := initcap(lower(bai)); end if;
  rua := regexp_replace(rua, '^R\.\s+', 'Rua ', 'i');
  rua := regexp_replace(rua, '^Av\.\s+', 'Avenida ', 'i');
  rua := regexp_replace(rua, '^Rod\.\s+', 'Rodovia ', 'i');
  if length(regexp_replace(rua, '^\S+\s+', '')) < 3 then return null; end if;

  return array[left(rua || case when num <> '' then ', ' || num else '' end, 150), left(bai, 80)];
end $function$;

-- Backfill do acervo ATIVO (o gatilho só age em INSERT/UPDATE; os lotes já gravados ficam vazios até alguém tocar
-- neles). Chamado em lotes pequenos — `select bastidor.reler_endereco_descricao(100);` até devolver 0 — porque
-- backfill em massa compete com o app (CLAUDE.md, 08/10). Só preenche o que está VAZIO; nunca sobrescreve.
create or replace function bastidor.reler_endereco_descricao(p_limite int default 100)
 returns int
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
declare n int;
begin
  with alvo as (
    select i.id, public.endereco_da_descricao(i.descricao, i.cidade) r
      from public.imoveis_leilao i
     where i.ativo and coalesce(btrim(i.endereco), '') = '' and i.descricao is not null
  ), lote as (
    select id, r from alvo where r is not null limit p_limite
  ), feito as (
    update public.imoveis_leilao i
       set endereco = l.r[1],
           bairro = case when coalesce(btrim(i.bairro), '') = '' and coalesce(l.r[2], '') <> '' then l.r[2] else i.bairro end,
           geocod_nivel = case when coalesce(i.geocod_nivel, '') in ('', 'cidade', 'bairro', 'falhou') then 'refazer' else i.geocod_nivel end
      from lote l
     where i.id = l.id and coalesce(btrim(i.endereco), '') = ''
    returning 1
  )
  select count(*) into n from feito;
  return n;
end $function$;
