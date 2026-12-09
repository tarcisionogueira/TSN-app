-- COLETA DIRETA DO ÍNDICE (09/12) — imobiliária local e portais lidos pelo pg_net (grátis), sem IA.
-- Medido em Feira de Santana/BA (casa): a pesquisa por IA trouxe 2, 10 e 9 amostras nas rodadas do dia, com links
-- inventados; as listagens abrem pelo pg_net (ZAP 1.091 casas à venda na cidade, Chaves na Mão 730, Kadosh 633 imóveis)
-- com URL, preço e área. Quem monta os endereços e lê o conteúdo é api/_indice-coleta-direta.js; aqui só buscar,
-- devolver o trecho útil da página e gravar. Estado entre chamadas em bastidor.req (tarefa 'indice_coleta').

-- 1) PEDIR: cada alvo é {url, fonte, origem, parser, tipo, especie, cidade, uf, bairro}. Não repete URL já na fila.
create or replace function public.indice_coleta_pedir(p_alvos jsonb)
returns integer
language plpgsql
security definer
set search_path to 'public', 'bastidor'
as $function$
declare v_n integer := 0;
begin
  if p_alvos is null or jsonb_typeof(p_alvos) <> 'array' then return 0; end if;
  with a as (
    select distinct on (x->>'url') x
      from jsonb_array_elements(p_alvos) x
     where x->>'url' ~ '^https://'
  ), f as (
    select a.x from a
     where not exists (select 1 from bastidor.req b
                        where b.tarefa = 'indice_coleta'
                          and (case when b.tarefa = 'indice_coleta' then b.extra::jsonb->>'url' end) = a.x->>'url')
     limit 25
  ), ins as (
    insert into bastidor.req (req, fonte, tarefa, extra)
    select public.pagina_pedir(f.x->>'url'), split_part(f.x->>'url', '/', 3), 'indice_coleta', f.x::text from f
    returning 1
  )
  select count(*) into v_n from ins;
  return v_n;
end $function$;

-- 2) LER: devolve, por página pronta, só o que o parser usa (blocos ld+json com lista de anúncios, ou os cartões do
-- modelo Tokko) — nunca a página inteira de ~1 MB. Tira da fila o que leu e o que o pg_net perdeu (>30 min sem resposta).
create or replace function public.indice_coleta_ler(p_max integer default 15)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'bastidor', 'net'
as $function$
declare v jsonb; v_perdidos integer := 0;
begin
  with prontos as (
    select b.req, b.extra::jsonb alvo, r.status_code st, r.error_msg erro, r.content c
      from bastidor.req b
      join net._http_response r on r.id = b.req
     where b.tarefa = 'indice_coleta'
     order by b.req
     limit greatest(1, least(p_max, 25))
  ), pags as (
    select p.req, p.alvo, p.st, p.erro,
           case when p.alvo->>'parser' = 'ldjson' then coalesce((
             select jsonb_agg(split_part(substr(x, strpos(x, '>') + 1), '</script>', 1))
               from regexp_split_to_table(coalesce(p.c, ''), '<script') x
              where x like '%application/ld+json%' and x like '%itemListElement%'), '[]'::jsonb)
           else '[]'::jsonb end blocos,
           case when p.alvo->>'parser' = 'tokko' then coalesce((
             select jsonb_agg(left(t.y, 6000))
               from regexp_split_to_table(coalesce(p.c, ''), '<!-- Imóvel-->') with ordinality t(y, i)
              where t.i > 1), '[]'::jsonb)
           else '[]'::jsonb end cartoes,
           btrim(substring(left(coalesce(p.c, ''), 100000) from '<title[^>]*>([^<]{0,160})')) titulo
      from prontos p
  ), tira as (
    delete from bastidor.req b using pags where b.req = pags.req returning 1
  )
  select jsonb_agg(jsonb_build_object('alvo', alvo, 'status', st, 'erro', erro, 'titulo', titulo,
                                      'blocos', blocos, 'cartoes', cartoes)) into v
    from pags;
  delete from bastidor.req b
   where b.tarefa = 'indice_coleta' and b.criado_em < now() - interval '30 minutes'
     and not exists (select 1 from net._http_response r where r.id = b.req);
  get diagnostics v_perdidos = row_count;
  return jsonb_build_object('paginas', coalesce(v, '[]'::jsonb), 'perdidos', v_perdidos);
end $function$;

-- 3) GRAVAR: amostra nova entra com o mês da coleta; a que já existia (mesma URL, coletada por nós) tem o mês renovado
-- — o anúncio continua no ar, então é oferta de AGORA. O preço e a URL vieram da listagem do próprio site, então a
-- prova do link é 'conferido' (o anúncio existe e mostra esse preço). origem: 'imobiliaria' (site da imobiliária) ou
-- 'portal'. Devolve {validas, novas, renovadas}.
create or replace function public.indice_coleta_gravar(p_amostras jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare v_validas integer := 0; v_novas integer := 0; v_renov integer := 0;
  v_mes date := date_trunc('month', current_date)::date;
begin
  if p_amostras is null or jsonb_typeof(p_amostras) <> 'array' then
    return jsonb_build_object('validas', 0, 'novas', 0, 'renovadas', 0);
  end if;
  -- Um comando só (CTEs): sem tabela temporária; as CTEs de escrita enxergam o banco de ANTES do comando, então a
  -- renovação (URLs que já existiam) e a inserção (URLs novas) nunca pegam a mesma linha.
  with v as (
    select e.*, case when e.especie = 'venda' then round(e.valor_total / e.area_m2) else round(e.valor_total / e.area_m2, 2) end valor_m2
      from (
        select distinct on (a->>'url', lower(a->>'especie'))
               lower(replace(a->>'cidade_norm', ' ', '')) cidade_norm, upper(a->>'uf') uf,
               nullif(lower(btrim(coalesce(a->>'bairro_norm', ''))), '') bairro_norm,
               a->>'tipo' tipo, lower(a->>'especie') especie,
               nullif(a->>'valor_total', '')::numeric valor_total, nullif(a->>'area_m2', '')::numeric area_m2,
               left(a->>'url', 500) url, nullif(btrim(coalesce(a->>'endereco', '')), '') endereco,
               left(coalesce(nullif(a->>'fonte', ''), 'coleta direta'), 120) fonte,
               case when a->>'origem' = 'imobiliaria' then 'imobiliaria' else 'portal' end origem
          from jsonb_array_elements(p_amostras) a
      ) e
     where coalesce(e.cidade_norm, '') <> '' and e.uf ~ '^[A-Z]{2}$'
       and e.especie in ('venda', 'locacao') and e.tipo in ('casa', 'apartamento', 'terreno', 'comercial')
       and not (e.tipo = 'terreno' and e.especie = 'locacao')
       and e.url ~ '^https://' and e.valor_total > 0 and e.area_m2 >= 10
       and public.indice_amostra_tem_ancora(e.endereco, null, null, e.bairro_norm)
  ), ren as (
    update public.indice_amostra x set data_ref = v_mes
      from v
     where x.url = v.url and x.especie = v.especie and x.data_ref < v_mes and x.fonte like '%(coleta direta)'
    returning 1
  ), ins as (
    insert into public.indice_amostra (cidade_norm, uf, bairro_norm, geo_grid, tipo, especie, valor_m2, valor_total, area_m2,
                                       data_ref, fonte, origem, url, endereco)
    select v.cidade_norm, v.uf, coalesce(v.bairro_norm, ''), '', v.tipo, v.especie, v.valor_m2, v.valor_total, v.area_m2,
           v_mes, v.fonte, v.origem, v.url, v.endereco
      from v
     where not exists (select 1 from public.indice_amostra x where x.url = v.url and x.especie = v.especie)
    -- Índice único (cidade, uf, espécie, R$/m², valor, mês, fonte): o mesmo imóvel anunciado por duas imobiliárias no
    -- mesmo portal, com o mesmo preço e área, é UMA oferta (1ª rodada em produção, 09/12, caiu em 23505 por isso).
    on conflict do nothing
    returning 1
  ), prova as (
    insert into public.indice_link_prova (url_hash, url, host, estado, http, titulo, motivo, verificado_em)
    select distinct on (md5(v.url)) md5(v.url), v.url, split_part(v.url, '/', 3), 'conferido', 200, null,
           'lido na listagem do próprio site (coleta direta): R$ ' || to_char(v.valor_total, 'FM999G999G999'), now()
      from v
    on conflict (url_hash) do update set estado = 'conferido', http = 200, motivo = excluded.motivo,
      verificado_em = excluded.verificado_em
    returning 1
  )
  select (select count(*) from v), (select count(*) from ins), (select count(*) from ren)
    into v_validas, v_novas, v_renov;

  return jsonb_build_object('validas', v_validas, 'novas', v_novas, 'renovadas', v_renov);
end $function$;

-- 4) CONFERÊNCIA DE LINK: "domínio não existe" só condena quando o host NUNCA respondeu. Uma falha de DNS num host que
-- já devolveu página (em outra URL) é instabilidade de resolução, não prova — vira 'nao_conferivel' e é reconferida.
-- (Em 09/12 a aguiarimobiliaria.com.br, acusada de "domínio não existe" em 15/11, respondeu 200 na home.)
create or replace function public.indice_prova_ler()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'bastidor', 'net'
as $function$
declare v_res jsonb;
begin
  with resp as (
    select b.req, b.extra url, b.fonte host, r.status_code st, r.error_msg erro, a.valor_total,
           left(coalesce(r.content, ''), 600000) c,
           btrim(regexp_replace(coalesce(substring(left(r.content, 200000) from '<title[^>]*>([^<]{0,200})'), ''), '\s+', ' ', 'g')) titulo,
           exists (select 1 from public.indice_link_prova o where o.host = b.fonte and o.http is not null) host_ja_respondeu
      from bastidor.req b
      join net._http_response r on r.id = b.req
      left join public.indice_amostra a on a.id = b.lote_id
     where b.tarefa = 'indice_prova'
  ), cls as (
    select resp.*,
      replace(to_char(round(valor_total), 'FM999,999,999'), ',', '.') p1,
      replace(to_char(round(valor_total / 1000) * 1000, 'FM999,999,999'), ',', '.') p2,
      (titulo ~* '^\s*[\d.]+\s+(im[óo]veis|apartamentos|casas|terrenos)|o maior site|compre e alugue|im[óo]veis direto com o propriet|n[ãa]o encontramos|p[áa]gina n[ãa]o encontrada|error 404|^\s*$') generico,
      (substring(c from 1 for 150000) ~* '(an[uú]ncio|im[óo]vel|oferta)\s+(n[ãa]o\s+(est[áa]\s+mais\s+)?dispon|indispon|removid|expirad|encerrad|n[ãa]o\s+encontrad|foi\s+vendid)') fim
      from resp
  ), clas as (
    select cls.*,
      case
        when st in (404, 410) then 'morto'
        when st is null and erro ~* 'resolve host' and not host_ja_respondeu then 'morto'
        when st between 200 and 299 and (fim or (generico and titulo <> '')) then 'morto'
        when st between 200 and 299 and not generico and valor_total > 0
             and (position(p1 in c) > 0 or position(p2 in c) > 0) then 'conferido'
        else 'nao_conferivel' end estado,
      case
        when st in (404, 410) then 'HTTP ' || st
        when st is null and erro ~* 'resolve host' and not host_ja_respondeu then 'domínio não existe'
        when st is null and erro ~* 'resolve host' then 'falha de DNS num site que já respondeu (reconferir)'
        when st between 200 and 299 and fim then 'página diz que o anúncio não está mais disponível'
        when st between 200 and 299 and generico and titulo <> '' then 'caiu em página genérica do portal: ' || left(titulo, 80)
        when st between 200 and 299 and not generico and valor_total > 0 and (position(p1 in c) > 0 or position(p2 in c) > 0) then 'preço ' || p1 || ' na página do anúncio'
        when st is null then 'sem resposta: ' || coalesce(left(erro, 80), '?')
        when st in (403, 429) or st >= 500 then 'portal bloqueou (HTTP ' || st || ')'
        else 'página sem o preço visível (montada por JavaScript ou preço diferente)' end motivo
      from cls
  ), up as (
    insert into public.indice_link_prova (url_hash, url, host, estado, http, titulo, motivo, verificado_em)
    select distinct on (md5(url)) md5(url), url, host, estado, st, left(titulo, 200), motivo, now() from clas
    on conflict (url_hash) do update set estado = excluded.estado, http = excluded.http, titulo = excluded.titulo,
      motivo = excluded.motivo, verificado_em = excluded.verificado_em
    returning estado
  ), fila as (
    delete from bastidor.req b using clas where b.req = clas.req and b.tarefa = 'indice_prova' returning 1
  )
  select jsonb_build_object(
    'lidas', (select count(*) from clas),
    'conferido', (select count(*) from up where estado = 'conferido'),
    'morto', (select count(*) from up where estado = 'morto'),
    'nao_conferivel', (select count(*) from up where estado = 'nao_conferivel'),
    'fila_limpa', (select count(*) from fila)) into v_res;
  return v_res;
end $function$;

-- 5) Cidades do piloto (lista viva em app_config; o cron lê a cada hora). Kadosh = imobiliária local (modelo Tokko).
insert into public.app_config (key, value, updated_at)
select 'indice_coleta_cidades',
       '[{"cidade":"Feira de Santana","uf":"BA","tipos":["casa","apartamento","terreno"],"paginas":12,"bairros":["Tomba"],"locais":[{"plataforma":"tokko","base":"https://kadoshimob.com.br","nome":"Kadosh Imobiliária","paginas":27}]}]',
       now()
 where not exists (select 1 from public.app_config where key = 'indice_coleta_cidades');

-- 6) Só o servidor (cron com service key) chama. SECURITY DEFINER nasce executável por anon neste banco.
revoke execute on function public.indice_coleta_pedir(jsonb), public.indice_coleta_ler(integer), public.indice_coleta_gravar(jsonb) from public, anon, authenticated;
