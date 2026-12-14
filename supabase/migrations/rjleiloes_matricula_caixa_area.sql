-- 14/12 — RJLEILOES com matrícula 0% e área 0% (647 lotes ativos, quase todos imóveis da Caixa revendidos).
-- A descrição gravada já traz os dois: "64 M2 DE ÁREA TOTAL, 41,32 M2 DE ÁREA PRIVATIVA … MATRÍCULA: 261947 … Nº DO BEM:
-- 8787718582750". O parser (scripts/scraper-rj.mjs) só lia "m²" e não montava o link da matrícula na Caixa, que tem o
-- mesmo endereço do acervo CEF (…/editais/matricula/<UF>/<nº do bem>.pdf). O parser foi corrigido no mesmo commit;
-- isto preenche o que já está no acervo, sem esperar a próxima coleta. Só onde o campo está vazio.
with x as (
  select id, estado,
    coalesce(substring(descricao from '(?i)(https://venda-imoveis\.caixa\.gov\.br/editais/matricula/[A-Z]{2}/[0-9]{10,}\.pdf)'),
      case when descricao ~* 'caixa|N.\.?\s*DO\s*BEM' and estado ~ '^[A-Z]{2}$'
                and substring(descricao from '(?i)N.\.?\s*DO\s*BEM\s*:?\s*([0-9]{10,})') is not null
           then 'https://venda-imoveis.caixa.gov.br/editais/matricula/' || estado || '/'
                || substring(descricao from '(?i)N.\.?\s*DO\s*BEM\s*:?\s*([0-9]{10,})') || '.pdf' end) as mat,
    coalesce(substring(descricao from '(?i)([0-9]{1,3}(?:\.[0-9]{3})*(?:,[0-9]{1,2})?)\s*M[2²]\s*(?:DE\s*)?.REA\s*PRIVATIVA'),
             substring(descricao from '(?i)([0-9]{1,3}(?:\.[0-9]{3})*(?:,[0-9]{1,2})?)\s*M[2²]\s*(?:DE\s*)?.REA\s*TOTAL'),
             substring(descricao from '(?i)([0-9]{1,3}(?:\.[0-9]{3})*(?:,[0-9]{1,2})?)\s*M[2²]\s*(?:DE\s*)?.REA\s*DO\s*TERRENO')) as area_txt
  from public.imoveis_leilao
  where fonte = 'RJLEILOES' and ativo
)
update public.imoveis_leilao i
   set link_matricula = coalesce(i.link_matricula, x.mat),
       anexos = case when x.mat is not null and i.link_matricula is null
                     then coalesce(i.anexos, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('tipo', 'matricula', 'nome', 'Matrícula (Caixa)', 'url', x.mat))
                     else i.anexos end,
       area_m2 = case when coalesce(i.area_m2, 0) = 0 and x.area_txt is not null
                      then replace(replace(x.area_txt, '.', ''), ',', '.')::numeric else i.area_m2 end
  from x
 where i.id = x.id
   and ((i.link_matricula is null and x.mat is not null) or (coalesce(i.area_m2, 0) = 0 and x.area_txt is not null));
