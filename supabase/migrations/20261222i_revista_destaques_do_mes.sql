-- REVISTA BIDPRO (22/12, dono): páginas "destaques do mês" com o que FOI ARREMATADO no período, montadas sozinhas
-- no dia da publicação, como o raio-x. Régua: percentual da AVALIAÇÃO (imóveis) e da FIPE (veículos). Nada de lucro
-- calculado nem preço de mercado: só o que a captura registrou (resultado_leilao + valor_lance_vencedor).
--
-- Cuidados de leitura (medidos em 22/12, últimos 30 dias):
--  * "encerrado" = vendido + sem_lance. `indeterminado` (não deu para apurar) fica FORA da taxa: contá-lo como não
--    vendido inventaria encalhe. A taxa vem com o tamanho da amostra para a página dizer de quantos lotes fala.
--  * lance fora de 5%..300% da avaliação é tratado como erro de captura e não entra nas medianas nem nos destaques.
--  * "mais caro arrematado" só entre residenciais (apartamento/casa): galpão de R$ 36 mi não é referência para o leitor.
--  * "maior desconto" exige 25% da avaliação (15% da FIPE): abaixo disso, em 22/12, só apareciam erros de captura
--    (casa de R$ 3,9 mi "vendida" por 6%). Em leilão de banco a mediana sai perto de 100%: ali a avaliação costuma
--    ser o valor do 1º leilão, e muito lote vende nele. Não é erro; a página explica.
--  * a captura NÃO guarda número de lances; "disputa" aqui = lance acima do mínimo, e a página diz isso.
create or replace function public.revista_destaques(p_dias integer default 30)
 returns jsonb language plpgsql stable set search_path to 'public'
as $function$
declare v jsonb; desde timestamptz := now() - make_interval(days => p_dias);
begin
  if current_user not in ('postgres', 'service_role') then raise exception 'somente servidor'; end if;
  with base as (
    select tipo, cidade, upper(estado) uf, bairro, modalidade, resultado_leilao r, valor_avaliacao a, valor_minimo m, valor_lance_vencedor l
      from imoveis_leilao where resultado_apurado_em >= desde and resultado_leilao in ('vendido', 'sem_lance')
    union all
    select tipo, cidade, upper(estado), bairro, modalidade, resultado_leilao, valor_avaliacao, valor_minimo, valor_lance_vencedor
      from imoveis_leilao_arquivo where resultado_apurado_em >= desde and resultado_leilao in ('vendido', 'sem_lance')),
  vend as (select *, l / a pct from base where r = 'vendido' and a > 0 and l > 0 and l between a * 0.05 and a * 3),
  vb as (select veiculo_titulo, uf, tipo_veiculo, r, f, l from (
           select coalesce(nullif(trim(concat_ws(' ', marca, modelo, ano_modelo)), ''), titulo) veiculo_titulo, upper(estado) uf,
                  tipo_veiculo, resultado_leilao r, valor_fipe f, valor_lance_vencedor l
             from veiculos_leilao where resultado_apurado_em >= desde and resultado_leilao in ('vendido', 'sem_lance')) z),
  vv as (select *, l / f pct from vb where r = 'vendido' and f > 0 and l > 0 and l between f * 0.05 and f * 3)
  select jsonb_build_object(
    'em', (now() at time zone 'America/Sao_Paulo')::date, 'dias', p_dias,
    'imoveis', jsonb_build_object(
      'encerrados', (select count(*) from base),
      'vendidos', (select count(*) from base where r = 'vendido'),
      'com_valor', (select count(*) from vend),
      'mediana_pct', (select round((percentile_cont(0.5) within group (order by pct))::numeric * 100) from vend),
      'acima_minimo', (select count(*) from vend where m > 0 and l > m * 1.001),
      'faixas', (select jsonb_agg(jsonb_build_array(f, n) order by o) from (
                  select case when pct < .4 then 'até 40%' when pct < .5 then '40 a 50%' when pct < .6 then '50 a 60%'
                              when pct < .7 then '60 a 70%' when pct < .8 then '70 a 80%' when pct <= 1 then '80 a 100%' else 'acima de 100%' end f,
                         min(pct) o, count(*) n from vend group by 1) x),
      'modalidades', (select jsonb_agg(jsonb_build_array(x.mod, x.vendidos, x.encerrados,
                         (select round((percentile_cont(0.5) within group (order by pct))::numeric * 100) from vend where coalesce(vend.modalidade, 'outra') = x.mod))
                         order by x.encerrados desc) from (
                  select coalesce(modalidade, 'outra') mod, count(*) filter (where r = 'vendido') vendidos, count(*) encerrados
                    from base group by 1) x),
      'ufs', (select jsonb_agg(jsonb_build_array(uf, vendidos, encerrados) order by vendidos desc) from (
                  select uf, count(*) filter (where r = 'vendido') vendidos, count(*) encerrados from base
                   where uf ~ '^[A-Z]{2}$' group by uf having count(*) >= 30 order by 2 desc limit 6) x),
      'mais_caro', (select jsonb_build_object('tipo', tipo, 'cidade', cidade, 'uf', uf, 'bairro', bairro, 'modalidade', modalidade, 'avaliacao', round(a), 'lance', round(l), 'pct', round(pct * 100))
                      from vend where tipo in ('apartamento', 'casa') order by l desc limit 1),
      'maior_desconto', (select jsonb_build_object('tipo', tipo, 'cidade', cidade, 'uf', uf, 'bairro', bairro, 'modalidade', modalidade, 'avaliacao', round(a), 'lance', round(l), 'pct', round(pct * 100))
                      from vend where tipo in ('apartamento', 'casa') and a >= 150000 and pct >= 0.25 order by pct limit 1),
      'maior_disputa', (select jsonb_build_object('tipo', tipo, 'cidade', cidade, 'uf', uf, 'bairro', bairro, 'modalidade', modalidade, 'avaliacao', round(a), 'minimo', round(m), 'lance', round(l), 'pct', round(pct * 100))
                      from vend where m >= 50000 and l > m * 1.001 order by l / m desc limit 1)),
    'veiculos', jsonb_build_object(
      'encerrados', (select count(*) from vb),
      'vendidos', (select count(*) from vb where r = 'vendido'),
      'com_valor', (select count(*) from vv),
      'mediana_pct', (select round((percentile_cont(0.5) within group (order by pct))::numeric * 100) from vv),
      'faixas', (select jsonb_agg(jsonb_build_array(f, n) order by o) from (
                  select case when pct < .3 then 'até 30%' when pct < .4 then '30 a 40%' when pct < .5 then '40 a 50%'
                              when pct < .6 then '50 a 60%' when pct < .7 then '60 a 70%' when pct <= 1 then '70 a 100%' else 'acima de 100%' end f,
                         min(pct) o, count(*) n from vv group by 1) x),
      'tipos', (select jsonb_agg(jsonb_build_array(t, n, med) order by n desc) from (
                  select coalesce(tipo_veiculo, 'outro') t, count(*) n, round((percentile_cont(0.5) within group (order by pct))::numeric * 100) med
                    from vv group by 1 order by 2 desc limit 5) x),
      'mais_caro', (select jsonb_build_object('veiculo', veiculo_titulo, 'uf', uf, 'fipe', round(f), 'lance', round(l), 'pct', round(pct * 100)) from vv order by l desc limit 1),
      'maior_desconto', (select jsonb_build_object('veiculo', veiculo_titulo, 'uf', uf, 'fipe', round(f), 'lance', round(l), 'pct', round(pct * 100)) from vv where f >= 30000 and pct >= 0.15 order by pct limit 1)))
    into v;
  return v;
end $function$;
-- Sem grant novo: a trava `current_user` acima já recusa qualquer papel que não seja o servidor (como revista_numeros).

-- Publicação: além do raio-x, carimba os destaques do mês nas páginas `destaques_imoveis` / `destaques_veiculos`.
create or replace function public.revista_publicar_vencidas()
 returns jsonb language plpgsql set search_path to 'public'
as $function$
declare e record; n jsonb; d jsonb; feitas jsonb := '[]'::jsonb; faltam jsonb := '[]'::jsonb; q integer;
begin
  -- Uma edição por mês, na data (regra_negocio['revista.mensal'])
  if current_user not in ('postgres', 'service_role') then raise exception 'somente servidor'; end if;
  for e in select id, titulo, coalesce(paginas, 12) pgs from ebooks_admin
            where colecao = 'revista' and publicada_em is null
              and publica_em <= (now() at time zone 'America/Sao_Paulo')::date
            order by edicao
  loop
    select count(*) into q from ebook_capitulos where ebook_id = e.id and conteudo_texto <> '';
    if q < e.pgs then
      faltam := faltam || jsonb_build_object('titulo', e.titulo, 'paginas', q);
      continue;
    end if;
    if n is null then n := revista_numeros(); d := revista_destaques(30); end if;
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
    update ebooks_admin set ativo = true, publicada_em = now() where id = e.id;
    feitas := feitas || jsonb_build_object('id', e.id, 'titulo', e.titulo);
  end loop;
  return jsonb_build_object('publicadas', feitas, 'incompletas', faltam);
end $function$;
