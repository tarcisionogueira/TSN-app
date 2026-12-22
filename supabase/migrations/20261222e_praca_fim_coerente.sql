-- 22/12 (invariante praca_fim_antes_do_inicio = 5): lote relistado com data nova (SUPORTE, ISABELLEIL, LEILAOBRASIL)
-- manteve o encerramento da edição anterior (ex.: 1ª praça em 14/12 com fim em 18/11). Encerramento anterior ao
-- dia da abertura é de outra edição: zera o fim, que volta a ser lido do documento vigente.
create or replace function public.praca_fim_coerente() returns trigger
language plpgsql set search_path to 'public' as $$
begin
  if new.praca1_fim is not null and new.data_leilao ~ '^\d{4}-\d{2}-\d{2}'
     and (new.praca1_fim at time zone 'America/Sao_Paulo')::date < left(new.data_leilao, 10)::date then
    new.praca1_fim := null;
  end if;
  if new.praca2_fim is not null and new.data_leilao_2 is not null
     and (new.praca2_fim at time zone 'America/Sao_Paulo')::date < (new.data_leilao_2 at time zone 'America/Sao_Paulo')::date then
    new.praca2_fim := null;
  end if;
  return new;
end $$;
create or replace trigger trg_zzzzz_praca_fim_coerente before insert or update of praca1_fim, praca2_fim, data_leilao, data_leilao_2
  on public.imoveis_leilao for each row execute function public.praca_fim_coerente();
-- corrige o que já está gravado (dispara o gatilho acima)
update public.imoveis_leilao set praca1_fim = praca1_fim
 where ativo and ((praca1_fim is not null and data_leilao ~ '^\d{4}-\d{2}-\d{2}' and (praca1_fim at time zone 'America/Sao_Paulo')::date < left(data_leilao,10)::date)
   or (praca2_fim is not null and data_leilao_2 is not null and (praca2_fim at time zone 'America/Sao_Paulo')::date < (data_leilao_2 at time zone 'America/Sao_Paulo')::date));
