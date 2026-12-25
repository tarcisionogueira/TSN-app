-- 25/12 — "30% da Totalidade do Imóvel Rural…" na DESCRIÇÃO (INNOVALEILOES 113981, Palmeirópolis/TO) escapava da regra
-- acervo.fracao_ideal: o título diz só "Imóvel Rural". Edital e decisão judicial confirmam a venda de 30% da matrícula 2.959.
-- Espelho de RE_PCT_DA_TOTALIDADE em scripts/lib/scraper-core.mjs (teste: scripts/testes/fracao-ideal.mjs).
-- Só vale quando a frase COMEÇA pela porcentagem ("relativos a 20% da totalidade do imóvel" é reserva legal).
-- Aplicado por ÂNCORA única (método de 20261205_fracao_pct_formas.sql): aborta se não achar 1 vez.
do $do$
declare
  def text;
  velho text := $v$or coalesce(p_titulo,'') ~* 'direitos\s+do\s+bem\s+de\s+[0-9]'$v$;
  novo text := $v$or coalesce(p_titulo,'') ~* 'direitos\s+do\s+bem\s+de\s+[0-9]'
    or coalesce(p_descricao,'') ~* '(^|[.;:\n])\s*[0-9]{1,2}([.,][0-9]+)?\s*%\s*(\([^)]{0,40}\)\s*)?da\s+totalidade\s+do\s+im[oó]vel'$v$;
  n int;
begin
  def := pg_get_functiondef('public.fracao_ideal_barrada(text,text)'::regprocedure);
  if position('totalidade' in def) > 0 then raise notice 'já aplicado'; return; end if;
  n := (length(def) - length(replace(def, velho, ''))) / length(velho);
  if n <> 1 then raise exception 'âncora encontrada % vezes em fracao_ideal_barrada — NÃO aplico às cegas', n; end if;
  execute replace(def, velho, novo);
end $do$;

-- O gatilho só reavalia quando título/descrição mudam: o ativo de hoje precisa do backfill.
update imoveis_leilao set ativo = false, suprimido_motivo = 'fracao_ideal', atualizado_em = now()
 where ativo and public.fracao_ideal_barrada(titulo, descricao);
