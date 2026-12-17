-- RECRUZAR: DOMÍNIO ESPELHO (17/12, pedido do dono: "Leilo GO").
-- leilomaster.com.br e leilo.com.br são o MESMO site (scripts/lib/leilo-parse.mjs): os 2 cadastros da junta com
-- leilomaster.com.br ficavam "codigo_sem_lote" porque os lotes (76 ativos, fonte LEILO) moram no host leilo.com.br.
-- O par (domínio da junta, host dos lotes) abaixo é provado, não palpite. Patch por substituição de texto no corpo
-- VIVO (mesmo método de 20261027_recruzar_lojas_superbid_mapa.sql).
do $$
declare d text := pg_get_functiondef('public.leiloeiro_junta_recruzar(boolean, text[])'::regprocedure); n text;
begin
  if d like '%espelho%' then
    raise notice 'recruzar já tem o mapa de domínios espelho — nada a fazer';
    return;
  end if;
  n := regexp_replace(d,
    '(where h\.fonte not in \(''EDITAL_DJEN'', ''LJUD''\) and j\.dominio is not null\s+and \(h\.host = j\.dominio or h\.host like j\.dpat)',
    '\1 or exists (select 1 from (values (''leilomaster.com.br'', ''leilo.com.br'')) espelho(dominio, host) where espelho.dominio = j.dominio and espelho.host = h.host)');
  if n = d then
    raise exception 'recruzar: trecho esperado não encontrado — a função mudou; patch NÃO aplicado';
  end if;
  execute n;
end $$;

select public.leiloeiro_junta_recruzar(true, array(
  select distinct dominio from public.leiloeiro_junta where coletado_via like '%codigo%' and dominio is not null
));
