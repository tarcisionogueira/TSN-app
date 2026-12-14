-- 14/12 (#680) — tipo do imóvel nos lotes do Radar de editais (fonte EDITAL_DJEN).
-- `editais_promover_pendentes` gravava tipo = 'imovel' fixo: 1.104 de 1.185 lotes ativos no balde genérico, e o monitor
-- acusava "tipologia fraca" todo dia (92–100% em 101 medições — nunca foi regressão, nunca houve leitura de tipo).
--
-- O texto é o edital ou a decisão inteira (~10 mil caracteres), com o bem citado no meio de jurisprudência, lista de
-- documentos exigidos e qualificação das partes. Procurar a palavra solta erra: "rural" casaria 513 lotes pelo texto
-- jurídico, "o sítio eletrônico" e "a Fazenda Pública" viram propriedade rural, o "apto 1004" do endereço do executado
-- vira apartamento. Por isso:
--   1. tira do texto a qualificação das partes (residente e domiciliado…, com sede…) e o modelo de lista de documentos
--      ("certificado de cadastro de imóvel rural (CCIR/INCRA), se imóvel rural");
--   2. o endereço já extraído pela IA vem primeiro ("…, apartamento 1002" / "sala 217, Edifício…"); vaga/box/garagem não
--      recebem tipo;
--   3. no texto, só construções que DESCREVEM um bem: artigo + substantivo ou substantivo + qualificador ("uma casa de
--      alvenaria", "apartamento nº 34", "prédio comercial", "imóvel rural denominado", "4,04 alqueires", "lote de terreno");
--   4. ordem apartamento → casa → comercial → rural → terreno (terreno com casa é casa; o terreno é o que sobra).
-- Sem sinal forte devolve NULL e o lote segue 'imovel' — melhor genérico do que errado.
-- Medido em seco sobre os 1.185 ativos antes de gravar: ~360 passam a ter tipo (o resto é decisão sem descrição do
-- bem — 215 nem têm matrícula, área ou endereço); amostra lida à mão de 60 lotes com
-- ~3 erros (casa demolida citada no histórico da matrícula; apartamento liberado da penhora citado na decisão).
create or replace function public.edital_tipo_bem(p_texto text, p_endereco text)
 returns text
 language sql
 immutable
 set search_path to 'public', 'pg_temp'
as $function$
  with t as (
    select regexp_replace(regexp_replace(regexp_replace(
             lower(public.sem_acento(coalesce(p_texto, ''))), '\s+', ' ', 'g'),
             '(residentes? e domiciliad[oa]s?|domiciliad[oa]s?|com sede|com endereco|estabelecid[oa]|\yenderecos?:|residir (na|no|em)|citacao d[oa] [a-z]+ para|no endereco indicado) [^;]{0,180}', ' ', 'g'),
             '(certificado de cadastro de imovel rural|\(?ccir[/ ]incra\)?|,? se imovel rural)', ' ', 'g') as t,
           lower(public.sem_acento(coalesce(p_endereco, ''))) as e
  )
  select case
    when e ~ '(\yvaga|\ybox\y|\ygaragem)' then null
    when e ~ '(\ysala|\yloja|\yconjunto comercial|\ygalpao)' then 'comercial'
    when e ~ '(\yapartamento|\yapto\y|\yap\.? ?n?[o.º]* ?\d)' then 'apartamento'
    when t ~ '(\y(um|o|ao|do|no) apartamento\y|\yapartamento (n[o.º]*\s*)?\d|\yapartamento (residencial|tipo|duplex))' then 'apartamento'
    when t ~ '(\yuma casa\y|\ycasa (residencial|de alvenaria|de madeira|terrea|geminada|assobradada|mista)|\y(um|o) sobrado\y|\ypredio (residencial|de alvenaria|de madeira|misto)|\yedificacao residencial)' then 'casa'
    when t ~ '(\ypredio comercial|\ysala comercial|\yuma sala\y|\y(um|o) galpao|\ygalpao (industrial|comercial)|\yloja (comercial|n[o.º]*\s*\d)|\yconjunto comercial)' then 'comercial'
    when t ~ '((?<!nao ao )\yimovel rural|\ypropriedade rural|\yuma? (fazenda|gleba|chacara)\y(?! (publica|nacional|estadual|municipal))|\yum sitio\y(?! eletronico)|\yarea de terras?\y(?! urbana)|\ychacara de terras?\y|\d\s*(hectares?|alqueires?)\y)' then 'rural'
    when t ~ '(\yum (terreno|lote de terreno|lote urbano)\y|\yterreno (urbano|situado|localizado|com area)|\ylote de terreno|\yarea de terras? urbana|\ydireitos [a-z]+ (sob|sobre) (o )?terreno)' then 'terreno'
  end
  from t
$function$;

revoke all on function public.edital_tipo_bem(text, text) from public, anon, authenticated;
grant execute on function public.edital_tipo_bem(text, text) to service_role;

-- Autoteste: casos reais do acervo (14/12). Falhou = a migração não aplica.
do $teste$
declare
  c record;
begin
  for c in select * from (values
    ('DO BEM A SER LEILOADO: Prédio comercial situado na Rua Dr. Francisco Portela, nº 2.772', null, 'comercial'),
    ('Contendo uma casa residencial de madeira, coberta de Eternit, com área de 76,00m²', null, 'casa'),
    ('bem(ns): “apartamento nº 104, situado no térreo, do bloco 06', null, 'apartamento'),
    ('possui 165,00 m², três quartos', 'Rua Professor Baltazar, Edifício Vega, apartamento 1002, Centro', 'apartamento'),
    ('imóvel', 'sala 217, Edifício Venâncio VI, SDS', 'comercial'),
    ('imóvel', 'vaga de estacionamento nº 33, Edifício Batel Diamond', null),
    ('recaiu a penhora sobre o imóvel rural denominado Fazenda Ferreira, matrícula nº 17.027', null, 'rural'),
    ('com área de 98.000,00m², ou sejam 4,0496 alqueires paulista sem benfeitorias', null, 'rural'),
    ('bem (lote 01): imóvel urbano: uma área de terra urbana consistente do lote nº 01 da quadra nº 98', null, 'terreno'),
    ('bem(ns): imóvel: lote de terreno urbano nº 8 (oito), da quadra nº 5', null, 'terreno'),
    ('imóvel penhorado — situado na Rua Aleixo Netto, nº 949, apartamento 101, Edifício Henrique Zacharias', null, 'apartamento'),
    ('matrícula nº 8.104 do Registro de Imóveis de Sarandi/PR: chácara de terras sob nº 17, da quadra nº 02', null, 'rural'),
    ('bem(ns): JB0008586 - [direitos aquisitivos sob terreno] com área de 200,00m²', null, 'terreno'),
    -- ruído que NÃO pode dar tipo:
    ('cadastrar-se no sítio eletrônico www.leiloes.com.br; exequente: a Fazenda Pública de Campo Mourão', null, null),
    ('c) o certificado de cadastro de imóvel rural (CCIR/INCRA), se imóvel rural e/ou d) a certidão do depositário', null, null),
    ('executado FULANO, residente e domiciliado à Travessa Curuzu nº 1872, apto 1004, bairro Marco; matrícula 123', null, null),
    ('o laudo descreveu o terreno, a área construída, a localização', null, null),
    ('intimando: Fulana, endereço: Avenida João Pessoa, 938, apartamento 33 - Centro', null, null),
    ('foi expedida carta de citação do executado para a Rua Edson, nº 630, apartamento 311-A, Campo Belo', null, null)
  ) v(texto, endereco, esperado)
  loop
    if public.edital_tipo_bem(c.texto, c.endereco) is distinct from c.esperado then
      raise exception 'edital_tipo_bem: "%" / "%" deu %, esperado %', left(c.texto, 60), c.endereco,
        coalesce(public.edital_tipo_bem(c.texto, c.endereco), 'NULL'), coalesce(c.esperado, 'NULL');
    end if;
  end loop;
end
$teste$;

-- A promoção do edital passa a gravar o tipo lido (o resto da função é o mesmo de antes).
create or replace function public.editais_promover_pendentes(p_teto integer default 60)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  e record; v_dedup jsonb; v_novo_id uuid;
  v_avaliados int := 0; v_ligados int := 0; v_novos int := 0; v_suspeitas int := 0; v_sem_id int := 0; v_moveis int := 0;
begin
  for e in
    select * from editais_leilao
     where status = 'processado' and imovel_id is null and promovido_em is null
       and imovel_cidade is not null and imovel_uf is not null
       and (imovel_endereco is not null or imovel_matricula is not null or valor_avaliacao is not null or lance_minimo is not null)
     order by criado_em asc
     limit p_teto
  loop
    v_avaliados := v_avaliados + 1;
    if public.edital_natureza_bem(coalesce(nullif(e.payload->>'texto', ''), e.texto_integral), e.imovel_matricula, e.imovel_area_m2) = 'movel' then
      update editais_leilao set promovido_em = now() where id = e.id;
      perform public.edital_para_veiculo(e.id);
      v_moveis := v_moveis + 1;
      continue;
    end if;
    v_dedup := public.editais_dedup_candidato(e.id);

    if v_dedup is not null and v_dedup->>'confianca' = 'forte' then
      update imoveis_leilao set
        numero_processo = coalesce(numero_processo, e.numero_processo),
        valor_avaliacao = case when coalesce(valor_avaliacao,0)=0 then e.valor_avaliacao else valor_avaliacao end,
        valor_minimo    = case when coalesce(valor_minimo,0)=0 then e.lance_minimo else valor_minimo end,
        ocupacao        = coalesce(ocupacao, e.ocupacao),
        url_lote        = coalesce(url_lote, e.leilao_plataforma_url)
       where id = (v_dedup->>'imovel_id')::uuid;
      update editais_leilao set imovel_id = (v_dedup->>'imovel_id')::uuid, promovido_em = now() where id = e.id;
      v_ligados := v_ligados + 1;
      continue;
    end if;

    insert into imoveis_leilao (
      fonte, fonte_id, titulo, tipo, modalidade, estado, cidade, endereco,
      valor_avaliacao, valor_minimo, area_m2, numero_processo, numero_matricula,
      data_leilao, data_leilao_2, ocupacao, leiloeiro, descricao, url_lote, ativo
    ) values (
      'EDITAL_DJEN', 'edital_' || e.id::text,
      left(coalesce(nullif(e.imovel_endereco,''), 'Imóvel em leilão judicial') || ' — ' || e.imovel_cidade || '/' || e.imovel_uf, 250),
      coalesce(public.edital_tipo_bem(e.texto_integral, e.imovel_endereco), 'imovel'),
      'judicial', e.imovel_uf, e.imovel_cidade, e.imovel_endereco,
      e.valor_avaliacao, e.lance_minimo, e.imovel_area_m2, e.numero_processo, e.imovel_matricula,
      to_char(e.data_praca_1::date, 'YYYY-MM-DD'), e.data_praca_2, e.ocupacao, e.leiloeiro_nome,
      e.texto_integral, e.leilao_plataforma_url, true
    )
    on conflict (fonte, fonte_id) do nothing
    returning id into v_novo_id;

    if v_novo_id is null then
      select id into v_novo_id from imoveis_leilao where fonte='EDITAL_DJEN' and fonte_id = 'edital_' || e.id::text;
    end if;

    update editais_leilao set
      imovel_id = v_novo_id,
      duplicata_suspeita_de = case when v_dedup is not null then (v_dedup->>'imovel_id')::uuid else null end,
      promovido_em = now()
     where id = e.id;

    if v_dedup is not null then v_suspeitas := v_suspeitas + 1; else v_novos := v_novos + 1; end if;
  end loop;

  select count(*) into v_sem_id from editais_leilao
   where status='processado' and imovel_id is null and promovido_em is null
     and (imovel_cidade is null or imovel_uf is null);

  return jsonb_build_object(
    'avaliados', v_avaliados, 'ligados_ao_acervo', v_ligados, 'novos', v_novos,
    'suspeitas_de_duplicidade', v_suspeitas, 'sem_identificacao_minima', v_sem_id, 'bens_moveis_ignorados', v_moveis
  );
end $function$;

-- Acervo já promovido: lê o tipo onde ainda está no balde genérico (nunca troca um tipo já definido).
update public.imoveis_leilao
   set tipo = public.edital_tipo_bem(descricao, endereco)
 where fonte = 'EDITAL_DJEN'
   and tipo = 'imovel'
   and public.edital_tipo_bem(descricao, endereco) is not null;
