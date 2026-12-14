-- 14/12 (dono, Feira de Santana / Nova Esperança): casas da CAIXA vendidas por leiloeiro credenciado (Baldissera,
-- plataforma Astavero) apareciam como "judicial · hipotecado". O campo `vara` do Astavero é "vara OU comitente" e
-- trazia "CEF - Caixa Econômica Federal"; o coletor tratava qualquer vara como juízo. O edital é o "Leilão Público
-- de Venda de Imóveis decorrentes da Alienação Fiduciária — Lei 9.514/97": EXTRAJUDICIAL. E o pagamento é "o de
-- cada imóvel, na página do anúncio em caixa.gov.br" (item 4.2 do edital) — a fonte autorizada é a coluna
-- financiamento Sim/Não do CSV da Caixa, que já mora no lote gêmeo `cef_<número do bem>`.
--
-- Gatilho (roda ANTES do que põe 'hipotecado' em judicial — ordem alfabética: trg_a_ < trg_default_): lote de
-- leiloeiro com "Número do bem: <13 dígitos>" e SEM processo é da Caixa → extrajudicial, e o pagamento vem do gêmeo
-- da Caixa; sem gêmeo, fica NULO (não sabemos — melhor que afirmar "à vista" ou "hipotecado").

create or replace function public.caixa_em_leiloeiro_herdar()
returns trigger language plpgsql set search_path to 'public', 'pg_temp' as $$
declare
  v_num text;
  v_forma text;
  v_achou boolean;
begin
  if new.fonte is distinct from 'CEF' and new.fonte is distinct from 'caixa'
     and coalesce(new.numero_processo, '') = ''
     and new.descricao ~* 'n[úu]mero do bem:?\s*\d{8,13}' then
    v_num := substring(new.descricao from '(?i)n[úu]mero do bem:?\s*(\d{8,13})');
    new.modalidade := 'extrajudicial';
    select c.forma_pagamento, true into v_forma, v_achou
      from imoveis_leilao c where c.fonte_id = 'cef_' || v_num limit 1;
    new.forma_pagamento := case when coalesce(v_achou, false) then v_forma else null end;
  end if;
  return new;
end $$;

create or replace trigger trg_a_caixa_em_leiloeiro
  before insert or update of modalidade, forma_pagamento, descricao, numero_processo on public.imoveis_leilao
  for each row execute function public.caixa_em_leiloeiro_herdar();

-- Acervo já gravado: o gatilho reclassifica ao tocar a linha.
update public.imoveis_leilao set modalidade = 'extrajudicial'
 where fonte not in ('CEF', 'caixa') and coalesce(numero_processo, '') = ''
   and descricao ~* 'n[úu]mero do bem:?\s*\d{8,13}';
