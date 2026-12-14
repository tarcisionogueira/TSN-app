-- 13/12/2026 — qa_invariantes() estourava o tempo de qa_invariantes_medido em 6 de 7 dias ("QA: invariantes NAO
-- avaliados" no alerta diário de fontes; qa_invariantes_execucao com ms ~30,2 s e ok=false desde 06/12).
--
-- Medido coluna a coluna (EXPLAIN ANALYZE do corpo): o bloco ativos_agg custava ~19 s de ~40 s, e a coluna c12
-- (bem_movel_barrado sobre os ~40 mil lotes ativos) era a maior dele. Dois custos somados:
--   1. bem_movel_barrado é SQL com SET search_path (não é embutida): cada chamada executa a consulta interna dela,
--      ~150 µs por lote, mesmo quando o texto não tem nada de veículo (6 s só passando o título);
--   2. a regex de classes de acento roda sobre título + descrição inteira (média 7 mil letras, até 20 mil).
--
-- Pré-filtro antes dela: a função só dá TRUE se (a) o título tem sinal de bem móvel ou (b) o texto tem
-- veículo/chassi/renavam. (a) vira uma regex simples no título (superconjunto dos sinais de título da função);
-- (b) vira strpos sobre lower(descricao), calculado UMA vez por lote (cross join lateral — cada menção a
-- `descricao` relia o TOAST). translate() no texto inteiro custou 21 s nos testes, por isso não.
-- Conferido em 13/12 sobre 60 mil lotes inativos: 287 barrados pela função, 0 fora do pré-filtro.
-- A função bem_movel_barrado NÃO muda (é usada em outros pontos): só o invariante deixa de chamá-la à toa.
--
-- Edição cirúrgica da definição vigente (40 KB): aceita a linha original da c12 ou a 1ª versão deste arquivo;
-- falha alto se nenhuma das duas estiver lá (definição divergiu do esperado).
do $mig$
declare
  d text := pg_get_functiondef('public.qa_invariantes()'::regprocedure);
  c12_original constant text := 'count(*) filter (where public.bem_movel_barrado(titulo, descricao)) as c12';
  c12_v1 constant text := 'count(*) filter (where (public.bem_movel_barrado(titulo, null)'
    || ' or strpos(lower(coalesce(titulo,'''') || '' '' || coalesce(descricao,'''')), ''culo'') > 0'
    || ' or strpos(lower(coalesce(titulo,'''') || '' '' || coalesce(descricao,'''')), ''cúlo'') > 0'
    || ' or strpos(lower(coalesce(titulo,'''') || '' '' || coalesce(descricao,'''')), ''hass'') > 0'
    || ' or strpos(lower(coalesce(titulo,'''') || '' '' || coalesce(descricao,'''')), ''renav'') > 0)'
    || ' and public.bem_movel_barrado(titulo, descricao)) as c12';
  c12_novo constant text := 'count(*) filter (where (lower(coalesce(titulo,'''')) ~ '
    || '''(ve[ií]culo|chassi|renavam|aeronave|helic|embarca|jet ?ski|motocicleta|motoneta|semirreboque|retroescavadeira|empilhadeira'
    || '|(vw|gm|chevrolet|volkswagen|fiat|ford|renault|toyota|honda|hyundai|nissan|peugeot|citro[eë]n|scania|iveco|volvo|mercedes)/'
    || '|(19|20)\d{2}/?(19|20)\d{2}|sucata|autom[oó]vel|aprox)'''
    || ' or strpos(t.desc_l, ''culo'') > 0 or strpos(t.desc_l, ''cúlo'') > 0'
    || ' or strpos(t.desc_l, ''hass'') > 0 or strpos(t.desc_l, ''renav'') > 0)'
    || ' and public.bem_movel_barrado(titulo, descricao)) as c12';
  from_original constant text := E'from imoveis_leilao i\n     where i.ativo\n  ),\n  anexos_agg';
  from_novo constant text := E'from imoveis_leilao i\n     cross join lateral (select lower(coalesce(i.descricao, \'\')) as desc_l) t\n     where i.ativo\n  ),\n  anexos_agg';
begin
  if position(c12_novo in d) > 0 and position(from_novo in d) > 0 then return; end if;   -- já aplicada
  if position(c12_original in d) > 0 then d := replace(d, c12_original, c12_novo);
  elsif position(c12_v1 in d) > 0 then d := replace(d, c12_v1, c12_novo);
  else raise exception 'qa_invariantes: linha da c12 não encontrada — definição divergiu'; end if;
  if position(from_original in d) = 0 then raise exception 'qa_invariantes: FROM de ativos_agg não encontrado — definição divergiu'; end if;
  d := replace(d, from_original, from_novo);
  execute d;
end
$mig$;

-- Mesmo depois do pré-filtro o painel inteiro mede ~33 s (13/12): o custo restante está espalhado pelas colunas que
-- releem jsonb/anexos/descrição dos ~40 mil lotes ativos — não há mais um vilão único. O teto de 30 s fazia o
-- monitor gravar "invariantes NAO avaliados" (as asserções de corretude simplesmente não rodavam). 90 s fica longe
-- dos 300 s do monitor-fontes-cron (o único chamador; a aba Qualidade lê o resultado gravado). A lentidão continua
-- VISÍVEL de propósito: o invariante qa_invariantes_lenta (limite 12 s) segue acusando até o painel ser reescrito
-- para ler sinais calculados na gravação do lote.
alter function public.qa_invariantes_medido() set statement_timeout = '90s';
