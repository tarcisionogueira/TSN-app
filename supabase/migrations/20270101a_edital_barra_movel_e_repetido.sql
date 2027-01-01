-- Entrada dos editais do Diário da Justiça: barrar o que não é imóvel e o edital repetido (dono, 01/01/2027).
-- Medido em 01/01: 51 anúncios de carro, máquina, gado etc. conferidos um a um, e `edital_natureza_bem` não
-- reconhecia nenhum; e 10 anúncios repetidos do mesmo processo.
--   Causa 1: a função lia só o PRIMEIRO "bem(ns)", que é frase padrão ("bem(ns) penhorado(s) à devedora..."),
--            e tomava "matriculado na Junta Comercial" (o leiloeiro) por matrícula de imóvel.
--   Causa 2: o dedup não olhava o processo, e a matrícula do edital nem sempre chega ao lote.
-- Na dúvida o edital segue como antes: esconder imóvel de verdade é pior que deixar passar um carro.

-- A régua anterior, sem mudança, vira a base.
create or replace function public.edital_natureza_bem_base(p_texto text, p_matricula text, p_area numeric)
 returns text language sql immutable set search_path to 'public'
as $function$
  with t as (select lower(regexp_replace(coalesce(p_texto,''), '<[^>]+>|\s+', ' ', 'g')) t),
  b0 as (select t, substring(t from '(?:descri[çc][ãa]o d[oe]s? bens?|\mbem\(ns\)|\mbe(?:m|ns)\s*\(\s*lote[^)]{0,20}\)\s*:?|\mbe(?:m|ns)\s*:)(.{0,255})') s0 from t),
  b as (select t, left(regexp_replace(s0, '^\s*[(:]?\s*(lote\s*(n[ºo°.]?\s*)?0?\d{1,3}\s*[:\-–)]?|\(?lote [úu]nico\)?\s*:?)\s*', ''), 120) s from b0),
  pos as (
    select t, s,
      nullif(regexp_instr(s, '(im[óo]vel|terreno|\mlote n|\mlote \d|\mcasa\M|apartamento|fazenda|matr[íi]cula|gleba|s[íi]tio|ch[áa]cara|pr[ée]dio|galp[ãa]o|sala comercial|m²|\mm2\M|hectare|alqueire|[áa]rea de terras?|lote urbano)'), 0) pi,
      nullif(regexp_instr(s, '(ve[íi]culo|placa|chassi|renavam|motocicl|\mmoto\M|autom[óo]vel|caminh[ãa]o|[ôo]nibus|trator|compressor|m[áa]quina|\mtorno\M|\mmesa\M|cadeira|equipamento|\mm[óo]veis\M|eletro|sucata|semovente|gado|bovino|embarca[çc][ãa]o|aparelho|celular|computador|notebook|j[óo]ia|estoque|mercadoria|carretinha|reboque|fotovoltaic|\msof[áa]\M|\mtvs?\M|televis|\mlitros\M|\mpotes?\M|marca/modelo)'), 0) pm,
      t ~ '(\mplacas? [a-z]{3}[- ]?\d|chassi|renavam)' ident_movel,
      t ~ '(matr[íi]cula|m²|\mm2\M|\mquadra\M|\mlote n|[áa]rea (total|constru[íi]da|privativa|de \d)|hectare|alqueire|im[óo]vel (industrial|residencial|comercial|rural|urbano|situado|localizado))' ident_imovel
    from b)
  select case
    when s is not null and pm is not null and (pi is null or pm < pi) then 'movel'
    when p_matricula is not null or coalesce(p_area, 0) > 0 then 'imovel'
    when s is not null and pi is not null then 'imovel'
    when ident_movel and not ident_imovel then 'movel'
    when ident_imovel then 'imovel'
    else 'indefinido' end
  from pos
$function$;

create or replace function public.edital_natureza_bem(p_texto text, p_matricula text, p_area numeric)
 returns text language sql immutable set search_path to 'public'
as $function$
  with t as (select regexp_replace(lower(regexp_replace(coalesce(p_texto,''), '<[^>]+>|\s+', ' ', 'g')),
                    'matr[íi]cul(a|ad[oa])\s*\(?(a|o)?\)?\s*(na|no|junto [àa]|perante a)?\s*(jucepar|jucesp|jucemg|jucis|jucees|jucema|junta comercial|famato)', ' ', 'g') t),
  -- TODAS as descrições de bem do edital, não só a primeira
  jan as (
    select left(regexp_replace(m[1], '^[\s:"“”''(–¿-]*((jb\d+|lote\s*(n[º°.]?\s*)?\d{1,3}|\d{1,2}\))\s*[:–¿).-]*\s*)*', ''), 120) s
      from t, regexp_matches(t, '(?:descri[çc][ãa]o d[oe]s? be(?:m|ns)|\mdescri[çc][ãa]o\s*:|\mbe(?:m|ns)\s*(?:\(\s*(?:ns|s)\s*\))?\s*[:–¿]|\mlote\s*(?:n[º°.]?\s*)?\d{1,3}\s*[:–¿-])\s*(.{0,160})', 'g') m),
  cls as (
    select nullif(regexp_instr(s, '(im[óo]ve(l|is)|terreno|\mlote (n|\d)|\mcasa\M|apartamento|fazenda|matr[íi]cula|gleba|s[íi]tio|ch[áa]cara|pr[ée]dio|galp[ãa]o|sala comercial|\mvagas?\M|garagem|m²|\mm2\M|hectare|alqueire|[áa]rea de terras?|propriedade rural|direitos? (possess|aquisit)|usufruto|nua.propriedade)'),0) pi,
           nullif(regexp_instr(s, '(ve[íi]culo|\mplacas? [a-z]{3}|chassi|renavam|motocicl|\mmoto\M|autom[óo]ve(l|is)|caminh[ãõa]|[ôo]nibus|\mtrator|colheitadeira|compressor|m[áa]quinas?\M|\mtornos?\M|injetora|coladeira|\mmotor\M|\mmesas?\M|cadeiras?|\mbalc[ãa]o|arma[çc][õo]es de|equipamento|\mm[óo]veis\M|eletro|sucata|semovente|\mgado\M|bovin|\mvacas?\M|su[íi]nos|le[ií]t[õo]es|fritadeira|embarca[çc][ãa]o|aparelho|celular|computador|notebook|j[óo]ia|estoque|mercadoria|carretinha|reboque|fotovoltaic|\msof[áa]\M|televis|pe[çc]as automotivas|\mpedras\M|\mrampa\M|a[çc][õo]es da empresa|ativos mobili[áa]rios|marca/modelo)'),0) pm
      from jan),
  lab as (select coalesce(bool_or(pi is not null and (pm is null or pi < pm)), false) imo,
                 coalesce(bool_or(pm is not null and (pi is null or pm < pi)), false) mov from cls),
  -- Qualquer sinal firme de imóvel no texto impede o "móvel" novo
  ev as (select
      t ~ '(matr[íi]culas?[^.;]{0,40}(registro|cart[óo]rio|\mcri\M|\msri\M|of[íi]cio)|matriculad[oa]s? (sob|no|na|n[º°])|im[óo]vel (ora |assim )?(penhorad|avaliad|constrit|situad|localizad|urban|rura|residencia|comercia|industria|objeto|descrit|matriculad|denominad|gerador|em quest)|(penhora|leil[ãa]o|aliena[çc][ãa]o|avalia[çc][ãa]o|praceamento|arremata[çc][ãa]o)( judicial| p[úu]blic[oa])* (d[oe]|sobre o) im[óo]vel|im(ó|&oacute;)vel j|\mlote\s+(n[º°.]?\s*)?\d+,? (da|na|quadra)|\mquadra\M|terreno|apartamento|\mcasa\M|hectare|alqueire|m²|\mm2\M)' imo,
      t ~ '((ve[íi]culos?|motocicletas?|caminh[ãõ][oe]s?|autom[óo]vel|trator|semoventes?|m[áa]quinas?|maquin[áa]rios?|bens m[óo]veis)( [^ ]+){0,6} (penhorad|apreendid|constrit|arrestad)|(penhora|penhorad[oa]s?|leil[ãa]o|aliena[çc][ãa]o|adjudica[çc][ãa]o|hasta p[úu]blica)( judicial| p[úu]blic[oa]| eletr[ôo]nic[oa])* (d[oae]s? |uma? )?(ve[íi]culo|motocicleta|caminh[ãa]o|autom[óo]vel|trator|semovente|m[áa]quina|bens m[óo]veis)|localiza[çc][ãa]o do bem m[óo]vel|\mplacas? [a-z]{3}[- ]?\d|\mchassi\M|renavam)' mov from t),
  v as (select public.edital_natureza_bem_base(p_texto, p_matricula, p_area) v2)
  select case
    when v.v2 = 'movel' then 'movel'
    when p_matricula is not null or coalesce(p_area, 0) > 0 then v.v2
    when lab.imo then case when v.v2 = 'indefinido' then 'imovel' else v.v2 end
    when (lab.mov or ev.mov) and not ev.imo then 'movel'
    else v.v2 end
  from v, lab, ev
$function$;

-- Sem security definer: quem chama é `editais_dedup_candidato`, que já roda com o dono; direto, vale a RLS.
-- O MESMO bem do MESMO processo já anunciado (ou já retirado por não ser imóvel).
-- Mesmo processo + mesma avaliação NÃO basta: em Praia Grande são dois apartamentos, de matrículas diferentes.
create or replace function public.edital_repetido_do_processo(p_edital_id uuid)
 returns uuid language sql stable set search_path to 'public'
as $function$
  with e as (
    select id, regexp_replace(coalesce(numero_processo,''), '\D', '', 'g') proc, imovel_uf uf, public.norm_cidade(imovel_cidade) cid,
           valor_avaliacao va, replace(substring(imovel_matricula from '\d[\d.]*'), '.', '') mat,
           nullif(regexp_replace(lower(coalesce(imovel_endereco,'')), '[^a-z0-9]', '', 'g'), '') en
      from editais_leilao where id = p_edital_id)
  select i.id
    from e
    join editais_leilao o on o.id <> e.id and o.imovel_id is not null and o.imovel_uf = e.uf and o.valor_avaliacao = e.va
    join imoveis_leilao i on i.id = o.imovel_id and i.fonte = 'EDITAL_DJEN'
     and (i.ativo or i.suprimido_motivo = 'edital_bem_movel')
   cross join lateral (select replace(substring(o.imovel_matricula from '\d[\d.]*'), '.', '') mat,
           nullif(regexp_replace(lower(coalesce(o.imovel_endereco,'')), '[^a-z0-9]', '', 'g'), '') en) k
   where length(e.proc) = 20 and e.va > 0
     and regexp_replace(coalesce(o.numero_processo,''), '\D', '', 'g') = e.proc
     and public.norm_cidade(o.imovel_cidade) = e.cid
     and case when e.mat is not null and k.mat is not null then e.mat = k.mat
              when e.en is not null and k.en is not null then e.en = k.en
              else true end
   order by i.ativo desc, i.criado_em
   limit 1
$function$;

do $mig$
declare d text;
begin
  d := pg_get_functiondef('public.editais_dedup_candidato(uuid)'::regprocedure);
  if position('edital_repetido_do_processo' in d) = 0 then
    d := replace(d, 'if e.imovel_uf is null then return null; end if;',
      'if e.imovel_uf is null then return null; end if;

  select public.edital_repetido_do_processo(p_edital_id) as id into cand;
  if cand.id is not null then
    return jsonb_build_object(''imovel_id'', cand.id, ''confianca'', ''forte'', ''motivo'', ''mesmo_processo'');
  end if;');
    if position('edital_repetido_do_processo' in d) = 0 then raise exception 'âncora não encontrada em editais_dedup_candidato'; end if;
    execute d;
  end if;
end $mig$;
