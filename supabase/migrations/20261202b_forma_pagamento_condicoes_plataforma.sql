-- 02/12 (#557): a forma de pagamento que a PLATAFORMA declara não pode ser apagada pelo card do dia seguinte.
-- O coletor do ZUK grava forma_pagamento 'a_vista' em todo lote (card da listagem) e só a página do lote diz o que o
-- vendedor oferece ("Sinal de 20% e o saldo em 420 parcelas"). A página é lida numa visita com teto de tempo (25 min),
-- então nem todo lote é revisitado todo dia. Agora o coletor grava o bloco em `condicoes_plataforma` (jsonb), e este
-- gatilho:
--   1) preserva `condicoes_plataforma` quando a gravação nova não a traz (card sem visita → null);
--   2) com `parcelamentoPermitido = true` declarado pela plataforma, a forma é 'financiado' (não judicial — no judicial
--      a proposta parcelada é condicional e a regra continua a de antes).
-- Quando a página é relida e o parcelamento sumiu, o coletor grava `parcelamentoPermitido: false` e o 'a_vista' vale.
-- Resto da função idêntico ao corpo em produção em 02/12.

create or replace function public.forma_pagamento_do_texto()
 returns trigger
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
declare
  pg jsonb;
begin
  if tg_op = 'UPDATE' and new.condicoes_plataforma is null and old.condicoes_plataforma is not null then
    new.condicoes_plataforma := old.condicoes_plataforma;
  end if;
  if coalesce(new.modalidade, '') = 'judicial' then
    return new;
  end if;
  if new.forma_pagamento is null or new.forma_pagamento = 'a_vista' then
    if coalesce(new.condicoes_plataforma ->> 'parcelamentoPermitido', '') = 'true' then
      new.forma_pagamento := 'financiado';
      return new;
    end if;
    if tg_op = 'UPDATE' and old.forma_pagamento = 'financiado' then
      pg := new.doc_fatos -> 'pagamento';
      if pg is not null and (
           pg ->> 'financiavel' = 'true' or pg ->> 'fgts' = 'true' or pg ->> 'parcelamentoPermitido' = 'true'
           or (pg ->> 'parcelas' ~ '^[0-9]+(\.[0-9]+)?$' and (pg ->> 'parcelas')::numeric >= 2)) then
        new.forma_pagamento := 'financiado';
        return new;
      end if;
    end if;
    if public.inferir_forma_pagamento_texto(new.titulo, new.descricao) = 'financiado' then
      new.forma_pagamento := 'financiado';
    end if;
  end if;
  return new;
end $function$;
