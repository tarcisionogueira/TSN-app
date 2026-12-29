-- REVISTA: PÁGINAS QUE SE PREENCHEM NA DATA (29/12, dono: curiosidades do mês, imóveis e veículos leiloados e arrematados).
-- Página com a chave `auto` guarda só título, intro e leitura; `linhas` vem daqui no dia da publicação.
create or replace function public.revista_cidade(p text)
 returns text
 language sql
 immutable
 set search_path to 'public'
as $function$
  select replace(replace(replace(replace(replace(replace(initcap(trim(p)), ' De ', ' de '), ' Da ', ' da '), ' Do ', ' do '), ' Das ', ' das '), ' Dos ', ' dos '), ' E ', ' e ')
$function$;

create or replace function public.revista_cidade_nome(p text[])
 returns text
 language sql
 immutable
 set search_path to 'public'
as $function$
  -- A grafia mais comum entre as que têm acento; sem nenhuma, a mais comum.
  select revista_cidade(x) from unnest(p) x
   group by revista_cidade(x) order by bool_or(x <> upper(x) and x ~ '[áàãâéêíóôõúç]') desc, count(*) desc, 1 limit 1
$function$;

create or replace function public.revista_paginas_vivas(p_dias integer default 30)
 returns jsonb
 language plpgsql
 stable
 set search_path to 'public'
as $function$
declare v jsonb; desde timestamptz := now() - make_interval(days => p_dias); hoje date := (now() at time zone 'America/Sao_Paulo')::date;
        ac constant text := 'áàãâäéèêëíìîïóòõôöúùûüç'; sa constant text := 'aaaaaeeeeiiiiooooouuuuc';
begin
  if current_user not in ('postgres', 'service_role') then raise exception 'somente servidor'; end if;
  with b as (
    select tipo, cidade, upper(estado) uf, resultado_leilao r, valor_minimo m, valor_lance_vencedor l, qtd_lances q
      from imoveis_leilao where resultado_apurado_em >= desde and resultado_leilao in ('vendido', 'sem_lance')
    union all
    select tipo, cidade, upper(estado), resultado_leilao, valor_minimo, valor_lance_vencedor, qtd_lances
      from imoveis_leilao_arquivo where resultado_apurado_em >= desde and resultado_leilao in ('vendido', 'sem_lance')),
  ve as (select tipo_veiculo t, upper(coalesce(nullif(marca_busca, ''), marca)) mk, resultado_leilao r, valor_fipe f, valor_lance_vencedor l
           from veiculos_leilao where resultado_apurado_em >= desde and resultado_leilao in ('vendido', 'sem_lance')),
  a as (select id, tipo, cidade, upper(estado) uf, valor_avaliacao av, valor_minimo m, data_leilao::date d, tem_edital_doc, tem_matricula_doc,
               lower(coalesce(titulo, '')) ti from imoveis_leilao where ativo),
  tp as (select case tipo when 'apartamento' then 'Apartamento' when 'casa' then 'Casa' when 'terreno' then 'Terreno' when 'comercial' then 'Comercial' when 'rural' then 'Rural' end nome,
                count(*) filter (where r = 'vendido') vd, count(*) n from b group by 1),
  cid as (select revista_cidade_nome(array_agg(cidade)) nome, uf, count(*) n,
                 percentile_cont(0.5) within group (order by m) med
            from a where m > 0 and coalesce(cidade, '') <> '' and uf ~ '^[A-Z]{2}$' group by translate(lower(trim(cidade)), ac, sa), uf order by 3 desc limit 10),
  t as (select (select count(*) from b) ie, (select count(*) from b where r = 'vendido') iv, (select count(*) from ve) vn, (select count(*) from ve where r = 'vendido') vv),
  disp as (select * from (select distinct on (cidade, l) tipo, cidade, uf, m, l, q from b
                           where r = 'vendido' and q > 1 and m > 0 and l > m and l <= m * 10 and tipo in ('apartamento', 'casa', 'terreno', 'comercial', 'rural') order by cidade, l, q desc) z order by q desc limit 7),
  fz as (select f.*, (select x.venda_m2 from fipezap_cidade x where x.cidade_norm = f.cidade_norm and x.uf = f.uf and x.mes = (f.mes - interval '1 year')::date) ant,
                (select x.locacao_m2 from fipezap_cidade x where x.cidade_norm = f.cidade_norm and x.uf = f.uf and x.locacao_m2 > 0 and x.mes > f.mes - interval '4 months' order by x.mes desc limit 1) loc
           from fipezap_cidade f where f.mes = (select max(mes) from fipezap_cidade where venda_m2 > 0) and f.venda_m2 > 0
            and f.cidade_norm in ('saopaulo','riodejaneiro','belohorizonte','brasilia','salvador','fortaleza','recife','portoalegre','curitiba','florianopolis','goiania','manaus','belem','natal')),
  orc as (select uf, count(*) filter (where m <= 100000) f1, count(*) filter (where m > 100000 and m <= 200000) f2, count(*) filter (where m > 200000 and m <= 300000) f3
            from a where m > 0 and tipo in ('apartamento', 'casa') and uf ~ '^[A-Z]{2}$' group by 1 order by count(*) desc limit 10),
  mc as (select mk, count(*) n, count(*) filter (where f > 0 and l between f * 0.05 and f * 3) cf,
                percentile_cont(0.5) within group (order by l / f) filter (where f > 0 and l between f * 0.05 and f * 3) med
           from ve where r = 'vendido' and coalesce(mk, '') <> '' group by 1 having count(*) >= 5 order by 2 desc limit 9),
  sem as (select s, hoje + s * 7 ini, hoje + s * 7 + 6 fim from generate_series(0, 5) s),
  lt as (select * from (select distinct on (translate(lower(cidade), ac, sa), uf) tipo, cidade, uf, d, m, av, id from a
                         where d between hoje + 10 and hoje + 50 and tipo in ('apartamento', 'casa') and tem_edital_doc and tem_matricula_doc
                           and av > 0 and m between 80000 and 450000 and m / av between 0.4 and 0.7 and uf ~ '^[A-Z]{2}$'
                           and ti !~ '(50 ?%|parte ideal|fra[cç][aã]o|direito|nua)' order by translate(lower(cidade), ac, sa), uf, md5(id::text)) z order by md5(id::text) limit 8)
  select jsonb_build_object(
    'martelo', (select jsonb_build_array(
        jsonb_build_array('Foram a leilão', replace(to_char(ie, 'FM999,999'), ',', '.'), replace(to_char(vn, 'FM999,999'), ',', '.')),
        jsonb_build_array('Foram arrematados', replace(to_char(iv, 'FM999,999'), ',', '.'), replace(to_char(vv, 'FM999,999'), ',', '.')),
        jsonb_build_array('De cada 100, venderam', round(100.0 * iv / nullif(ie, 0))::text, round(100.0 * vv / nullif(vn, 0))::text),
        jsonb_build_array('Arremates por dia', round(iv::numeric / p_dias)::text, round(vv::numeric / p_dias)::text),
        jsonb_build_array('Tipo campeão', (select nome || ' (' || replace(to_char(vd, 'FM999,999'), ',', '.') || ')' from tp where nome is not null order by vd desc limit 1),
          (select initcap(replace(t, '_', ' ')) || ' (' || n || ')' from (select t, count(*) n from ve where r = 'vendido' and t is not null group by 1 order by 2 desc limit 1) x)),
        jsonb_build_array('Estado ou marca campeã', (select uf || ' (' || n || ')' from (select uf, count(*) n from b where r = 'vendido' and uf ~ '^[A-Z]{2}$' group by 1 order by 2 desc limit 1) x),
          (select initcap(mk) || ' (' || n || ')' from mc order by n desc limit 1))) from t where ie > 0 and vn > 0),
    'tipos', (select jsonb_agg(jsonb_build_array(nome, replace(to_char(vd, 'FM999,999'), ',', '.') || ' de ' || replace(to_char(n, 'FM999,999'), ',', '.'), round(100.0 * vd / n) || '%') order by vd::numeric / n desc) from tp where nome is not null and n >= 20),
    'cidades', (select jsonb_agg(jsonb_build_array(nome || ' (' || uf || ')', replace(to_char(n, 'FM999,999'), ',', '.'), 'R$ ' || round(med / 1000) || ' mil') order by n desc) from cid),
    'disputas', (select jsonb_agg(jsonb_build_array(initcap(tipo) || ' em ' || revista_cidade(cidade) || ' (' || uf || ')', q::text, 'R$ ' || replace(to_char(round(m / 1000), 'FM999,999'), ',', '.') || ' mil', 'R$ ' || replace(to_char(round(l / 1000), 'FM999,999'), ',', '.') || ' mil') order by q desc) from disp),
    'capitais', (select jsonb_agg(jsonb_build_array(cidade_rotulo, 'R$ ' || replace(to_char(venda_m2, 'FM999,999'), ',', '.'), case when ant > 0 then replace(to_char((venda_m2 / ant - 1) * 100, 'SGFM990.0'), '.', ',') || '%' else '-' end,
                   case when loc > 0 then replace(to_char(loc * 1200 / venda_m2, 'FM990.0'), '.', ',') || '%' else '-' end) order by venda_m2 desc) from fz),
    'capitais_mes', (select to_char(max(mes), 'MM/YYYY') from fz),
    'orcamento', (select jsonb_agg(jsonb_build_array(uf, replace(to_char(f1, 'FM999,999'), ',', '.'), replace(to_char(f2, 'FM999,999'), ',', '.'), replace(to_char(f3, 'FM999,999'), ',', '.')) order by f1 + f2 + f3 desc) from orc),
    'marcas', (select jsonb_agg(jsonb_build_array(case when length(mk) <= 3 then mk else initcap(mk) end, n::text, case when cf >= 5 then round((med * 100)::numeric) || '%' else '-' end) order by n desc) from mc),
    'agenda', (select jsonb_agg(jsonb_build_array(to_char(ini, 'DD/MM') || ' a ' || to_char(fim, 'DD/MM'),
                   replace(to_char((select count(*) from a where d between ini and fim), 'FM999,999'), ',', '.'),
                   replace(to_char((select count(*) from veiculos_leilao c where c.ativo and c.data_leilao::date between ini and fim), 'FM999,999'), ',', '.')) order by s) from sem),
    'lotes', (select jsonb_agg(jsonb_build_array(initcap(tipo) || ' em ' || revista_cidade(cidade) || ' (' || uf || ')', to_char(d, 'DD/MM'), 'R$ ' || round(m / 1000) || ' mil', round(100 * m / av) || '%') order by d) from lt))
    into v;
  return v;
end $function$;

create or replace function public.revista_publicar_vencidas()
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $function$
declare e record; n jsonb; d jsonb; w jsonb; feitas jsonb := '[]'::jsonb; faltam jsonb := '[]'::jsonb; q integer; minimo integer; vazia text; em text;
begin
  -- Uma edição por mês, na data (regra_negocio['revista.mensal']); abaixo de `paginas_min` ela espera e vira alerta.
  if current_user not in ('postgres', 'service_role') then raise exception 'somente servidor'; end if;
  select coalesce((valor ->> 'paginas_min')::integer, 12) into minimo from regra_negocio where chave = 'revista.mensal';
  em := to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM/YYYY');
  for e in select id, titulo, greatest(coalesce(paginas, 12), coalesce(minimo, 12)) pgs from ebooks_admin
            where colecao = 'revista' and publicada_em is null
              and publica_em <= (now() at time zone 'America/Sao_Paulo')::date
            order by edicao
  loop
    select count(*) into q from ebook_capitulos where ebook_id = e.id and conteudo_texto <> '';
    if q < e.pgs then
      faltam := faltam || jsonb_build_object('titulo', e.titulo, 'paginas', q);
      continue;
    end if;
    if n is null then n := revista_numeros(); d := revista_destaques(30); w := revista_paginas_vivas(30); end if;
    -- Página viva sem dado não sai em branco: a edição espera e o alerta diz qual é.
    select string_agg(conteudo_texto::jsonb ->> 'auto', ', ') into vazia from ebook_capitulos
     where ebook_id = e.id and conteudo_texto like '{%' and conteudo_texto::jsonb ->> 'auto' <> 'indice'
       and coalesce(jsonb_array_length(nullif(w -> (conteudo_texto::jsonb ->> 'auto'), 'null'::jsonb)), 0) < 3;
    if vazia is not null then
      faltam := faltam || jsonb_build_object('titulo', e.titulo, 'sem_dados', vazia);
      continue;
    end if;
    update ebook_capitulos
       set conteudo_texto = jsonb_set(conteudo_texto::jsonb, '{dados}',
             case conteudo_texto::jsonb ->> 'tipo'
               when 'raiox_imoveis' then (n -> 'imoveis') || jsonb_build_object('em', n -> 'em')
               when 'raiox_veiculos' then (n -> 'veiculos') || jsonb_build_object('em', n -> 'em')
               when 'destaques_imoveis' then (d -> 'imoveis') || jsonb_build_object('em', d -> 'em', 'dias', d -> 'dias')
               else (d -> 'veiculos') || jsonb_build_object('em', d -> 'em', 'dias', d -> 'dias') end)::text,
           atualizado_em = now()
     where ebook_id = e.id and conteudo_texto like '{%'
       and conteudo_texto::jsonb ->> 'tipo' in ('raiox_imoveis', 'raiox_veiculos', 'destaques_imoveis', 'destaques_veiculos');
    update ebook_capitulos
       set conteudo_texto = (conteudo_texto::jsonb || jsonb_build_object('linhas', w -> (conteudo_texto::jsonb ->> 'auto'),
             'fonte', replace(replace(conteudo_texto::jsonb ->> 'fonte', '{data}', em), '{mes}', coalesce(w ->> 'capitais_mes', ''))))::text,
           atualizado_em = now()
     where ebook_id = e.id and conteudo_texto like '{%' and conteudo_texto::jsonb ->> 'auto' <> 'indice';
    -- Índice: a primeira página de cada `secao`, com o número que ela tem hoje.
    update ebook_capitulos i
       set conteudo_texto = (i.conteudo_texto::jsonb || jsonb_build_object('linhas', (
             select jsonb_agg(jsonb_build_array(c.conteudo_texto::jsonb ->> 'secao', c.ordem::text) order by c.ordem)
               from ebook_capitulos c where c.ebook_id = e.id and c.conteudo_texto like '{%' and c.conteudo_texto::jsonb ? 'secao')))::text,
           atualizado_em = now()
     where i.ebook_id = e.id and i.conteudo_texto like '{%' and i.conteudo_texto::jsonb ->> 'auto' = 'indice';
    update ebooks_admin set ativo = true, publicada_em = now() where id = e.id;
    feitas := feitas || jsonb_build_object('id', e.id, 'titulo', e.titulo);
  end loop;
  return jsonb_build_object('publicadas', feitas, 'incompletas', faltam);
end $function$;
