-- 01/01/2027 (dono): a aula gratuita passa a ser toda terça, às 20h (Brasília). Cadastra 12, 19 e 26/01 com o grupo e o link da
-- de 05/01. O texto deixa de dizer "é a única data". Idempotente: não duplica campanha já cadastrada.
with base as (
  select l from app_config, jsonb_array_elements(value::jsonb) l where key = 'wa_lancamentos' and l->>'campanha' = 'lanc-20270105'
), txt as (
  select l, replace(l->>'oferta', 'É a única data: não ofereça outra noite.', 'Não pode nessa terça: ofereça a seguinte, se estiver em PRÓXIMAS AULAS.') o from base
), novas as (
  select txt.l || jsonb_build_object(
    'campanha', 'lanc-' || to_char(d, 'YYYYMMDD'),
    'data', to_char(d, 'YYYY-MM-DD') || 'T23:00:00.000Z',
    'grupo_ate', to_char(d + 1, 'YYYY-MM-DD') || 'T02:00:00.000Z',
    'oferta', replace(replace(replace(o, 'terça, 05/01, às 20h (Brasília)', 'terça, ' || to_char(d, 'DD/MM') || ', às 20h (Brasília)'),
      'JÁ PARTICIPOU em dezembro: não convide de novo', 'JÁ PARTICIPOU de qualquer aula: não convide de novo'),
      'VIU 29/12 NA PÁGINA: diga que a aula será em 05/01.', 'FOI CONVIDADA PARA UMA AULA ANTERIOR: antes de convidar, pergunte se ela conseguiu participar.')) n, d
  from txt, unnest(array[date '2027-01-12', date '2027-01-19', date '2027-01-26']) d
), lista as (
  select jsonb_agg(case when l->>'campanha' = 'lanc-20270105' then l || jsonb_build_object('oferta', (select o from txt)) else l end order by n) v
    from app_config, jsonb_array_elements(value::jsonb) with ordinality t(l, n) where key = 'wa_lancamentos'
)
update app_config set value = (select v || coalesce((select jsonb_agg(n order by d) from novas where not v @> jsonb_build_array(jsonb_build_object('campanha', n->>'campanha'))), '[]'::jsonb) from lista)::text
 where key = 'wa_lancamentos' and exists (select 1 from base);

-- A diretriz nº 4 (não dizer "ao vivo" nem "gravação") ganha a resposta para quem pergunta direto.
update ia_diretrizes set regra = regra || ' Se ela perguntar direto se é ao vivo, responda a verdade em uma frase: "Não é ao vivo, é uma aula online com hora marcada", e siga a conversa.'
 where id = 4 and regra not like '%hora marcada%';
