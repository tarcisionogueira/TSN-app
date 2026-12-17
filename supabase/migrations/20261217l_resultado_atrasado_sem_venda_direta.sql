-- 17/12: o invariante crítico `resultado_leilao_atrasado` (c16 de qa_invariantes) contava VENDA DIRETA.
-- O apurar-resultado-leilao-cron NUNCA apura venda direta, de propósito: não existe "resultado de leilão" numa
-- proposta, e o data_fim dela é o prazo da oferta. Os 14 imóveis do alarme em 17/12 eram TODOS venda direta
-- (Hasta, Clademir, Trevisan, Nelci). O alarme era falso por desenho e escondia o atraso verdadeiro, se houvesse.
-- Troca cirúrgica do trecho do c16 no corpo vigente; falha alto se o trecho não estiver lá (corpo divergiu).
do $mig$
declare
  d text := pg_get_functiondef('public.qa_invariantes()'::regprocedure);
  velho text := $v$count(*) filter (where resultado_leilao is null and data_fim < (now() at time zone 'America/Sao_Paulo')::date - 2) as c16$v$;
  novo  text := $n$count(*) filter (where resultado_leilao is null and data_fim < (now() at time zone 'America/Sao_Paulo')::date - 2 and modalidade is distinct from 'venda_direta') as c16$n$;
begin
  if (length(d) - length(replace(d, velho, ''))) / length(velho) <> 1 then
    raise exception 'qa_invariantes: trecho do c16 não encontrado exatamente 1 vez — corpo divergiu, revisar à mão';
  end if;
  execute replace(d, velho, novo);
end
$mig$;
