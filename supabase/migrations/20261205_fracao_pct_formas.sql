-- 05/12 (pedido do dono) — PORCENTAGEM DO BEM NO TÍTULO: as formas que escapavam da regra acervo.fracao_ideal.
-- Espelho de RE_FATIA_TITULO em scripts/lib/scraper-core.mjs (teste: scripts/testes/fracao-ideal.mjs).
-- Passavam 31 fatias ATIVAS: "50% sobre Chácara" (sem artigo), "66% - Fazenda" / "MG - 2,2727% - Imóveis" (hífen),
-- "(50%) Imóvel Rural" (parêntese), "25% de uma unidade autônoma", "50% dos Direitos", "FRAÇÃO DE 5% pertencente…",
-- "Fazenda (penhora de 50%)", "REPRESENTA 11,53% DO TODO", "PARTE DE UMA GLEBA", "Direitos do bem de 7.14%".
-- Medido antes de aplicar: 31 barrados, todos fatia, 0 imóvel inteiro ("Sinal de 30% e saldo em 240x" segue passando).
-- Aplicado por ÂNCORA única (mesmo método de 20261101_fracao_ideal_equivalente_a.sql): aborta se não achar 1 vez.
do $do$
declare
  def text;
  velho text := $v$|sala|loja|galp)'$v$;
  novo text := $v$|sala|loja|galp)'
    or coalesce(p_titulo,'') ~* '(^|[^0-9,.])[0-9]{1,2}([.,][0-9]+)?\s*%\s*(\([^)]{0,20}\)\s*)?((d[oa]s?|de(\s+(uma?|m))?|sobre(\s+(uma?|[oa]))?)\s+|[-–:]\s*)(im[oó]ve(l|is)|bem|pr[eé]dio|casa|apartamento|lote|terreno|terras?|gleba|fazenda|s[íi]tio|ch[áa]cara|sala|loja|galp|barrac|[áa]rea|propriedade|unidade|quinh|vaga|garagem|sorte|direitos)'
    or coalesce(p_titulo,'') ~* '\(\s*[0-9]{1,2}([.,][0-9]+)?\s*%\s*\)\s*(im[oó]ve(l|is)|bem|pr[eé]dio|casa|apartamento|lote|terreno|terras?|gleba|fazenda|s[íi]tio|ch[áa]cara|sala|loja|galp|barrac|[áa]rea|propriedade|unidade|quinh|vaga|garagem|sorte|direitos)'
    or coalesce(p_titulo,'') ~* '(fra[çc][ãa]o|penhora)\s+de\s+[0-9]{1,2}([.,][0-9]+)?\s*%'
    or coalesce(p_titulo,'') ~* '[0-9]{1,2}([.,][0-9]+)?\s*%\s+(do\s+todo|pert[a-zà-ú]+)'
    or coalesce(p_titulo,'') ~* '\mparte\s+de\s+uma?\s+(im[oó]ve(l|is)|bem|pr[eé]dio|casa|apartamento|lote|terreno|terras?|gleba|fazenda|s[íi]tio|ch[áa]cara|sala|loja|galp|barrac|[áa]rea|propriedade|unidade|quinh|vaga|garagem|sorte|direitos)'
    or coalesce(p_titulo,'') ~* 'direitos\s+do\s+bem\s+de\s+[0-9]'$v$;
  n int;
begin
  def := pg_get_functiondef('public.fracao_ideal_barrada(text,text)'::regprocedure);
  if position('penhora)\s+de' in def) > 0 then raise notice 'já aplicado'; return; end if;
  n := (length(def) - length(replace(def, velho, ''))) / length(velho);
  if n <> 1 then raise exception 'âncora encontrada % vezes em fracao_ideal_barrada — NÃO aplico às cegas', n; end if;
  execute replace(def, velho, novo);
end $do$;

-- O gatilho imovel_barrar_fracao_ideal só reavalia quando título/descrição mudam: os ativos de hoje precisam do backfill.
update imoveis_leilao set ativo = false, suprimido_motivo = 'fracao_ideal', atualizado_em = now()
 where ativo and public.fracao_ideal_barrada(titulo, descricao);
