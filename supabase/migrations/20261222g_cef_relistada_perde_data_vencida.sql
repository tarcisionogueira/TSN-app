-- 22/12 (#765): CAIXA RELISTADA SUMIA COMO "PRAÇA VENCIDA".
-- O CSV da Caixa não traz data (manda data_leilao = null) e `preservar_data_leilao` mantinha a data da edição
-- ANTERIOR. Quando a Caixa abre licitação/leilão novo para o mesmo imóvel (mesmo número, mesma modalidade),
-- a data velha (jul–out) chegava ao `trg_zz_desativa_leilao_encerrado` e o lote era desligado na própria gravação.
-- Em 21/12 (importação manual, 23h UTC) foram 3.396 lotes; amostra de 40 no site da Caixa: 19 à venda com
-- licitação/leilão em jan–fev/2027 (ex.: 8444415807396, Timon, licitação 13/01/2027), 19 já fora do site.
-- E 1.630 deles carregavam resultado 'vendido' (out/26) — falso: vendido some da lista da Caixa.
--
-- Regra nova: gravação SEM data (= vinda do CSV) de lote CEF de leilão/licitação cuja edição gravada já terminou
-- (todas as datas antes de hoje) zera as datas e o resultado da edição anterior. O lote segue no ar como
-- "data a confirmar" (está no CSV ⇒ está à venda) e o `enriquecer-datas-cef` (fila por data_leilao nula) lê a data
-- nova no site; se a Caixa tirou o imóvel do site, o mesmo coletor desliga como sumiu_da_fonte.
-- Edição ainda em curso (data de hoje em diante, inclusive 2ª praça futura) continua preservada como antes.
create or replace function public.preservar_data_leilao()
 returns trigger
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
begin
  if new.data_leilao is null or btrim(new.data_leilao) = '' then
    if new.modalidade = 'venda_direta' then
      new.data_leilao := null;
      new.data_leilao_2 := null;
    elsif new.modalidade = 'venda_online'
          and old.data_leilao ~ '^\d{4}-\d{2}-\d{2}'
          and left(old.data_leilao, 10)::date < current_date - 2
          and old.data_leilao_2 is null then
      new.data_leilao := null;
    elsif new.fonte = 'CEF'
          and coalesce(new.modalidade, '') in ('extrajudicial', 'licitacao_aberta')
          and old.data_leilao ~ '^\d{4}-\d{2}-\d{2}'
          and greatest(left(old.data_leilao, 10)::date,
                       (old.data_leilao_2 at time zone 'America/Sao_Paulo')::date,
                       (old.praca1_fim at time zone 'America/Sao_Paulo')::date,
                       (old.praca2_fim at time zone 'America/Sao_Paulo')::date,
                       old.data_fim) < current_date then
      -- edição anterior encerrada e o imóvel de volta à lista: nada da edição velha vale para a nova
      new.data_leilao := null;
      new.data_leilao_2 := null;
      new.praca1_fim := null;
      new.praca2_fim := null;
      new.data_fim := null;
      new.valor_minimo_2 := null;
      new.resultado_leilao := null;
      new.resultado_origem := null;
      new.resultado_apurado_em := null;
      new.valor_lance_vencedor := null;
    else
      new.data_leilao := old.data_leilao;
    end if;
  end if;
  return new;
end;
$function$;
