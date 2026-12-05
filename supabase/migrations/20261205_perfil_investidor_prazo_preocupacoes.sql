-- Perfil do investidor (05/12, decisão do dono): duas perguntas novas na triagem e faixa de capital mais fina.
--
-- 1. `primeiro_lance_prazo` — "Quando pretende dar o primeiro lance?" É a pergunta que mais prevê compra:
--    separa quem vai operar em 30 dias de quem está estudando. `ja_opero` existe para o especialista que usa o
--    sistema (o dono pediu resposta adequada a quem já opera).
-- 2. `preocupacoes` — "O que mais te preocupa no leilão?" (múltipla). Base da biblioteca de objeções da IA.
--    `nenhuma` é exclusiva (a tela desmarca as outras) e é a resposta do especialista.
-- 3. Faixa de capital = valor DISPONÍVEL PARA OPERAR EM LEILÃO, não patrimônio. A faixa "até R$ 150 mil"
--    juntava 59% das respostas (87 de 148) e não separava quem tem R$ 20 mil de quem tem R$ 140 mil:
--    ganha `ate_50k` e `50_150k`. `ate_150k` continua VÁLIDA (é o dado de quem respondeu antes); a triagem
--    volta a perguntar só a essas pessoas para refinar.
alter table public.perfis
  add column if not exists primeiro_lance_prazo text
    check (primeiro_lance_prazo in ('30d','3m','6m','estudando','ja_opero')),
  add column if not exists preocupacoes text[]
    check (preocupacoes <@ array['dividas_documentacao','ocupado','perder_dinheiro','calcular_lucro','tempo','nenhuma']::text[]);

comment on column public.perfis.primeiro_lance_prazo is 'Triagem (05/12): quando pretende dar o primeiro lance — 30d | 3m | 6m | estudando | ja_opero';
comment on column public.perfis.preocupacoes is 'Triagem (05/12): o que mais preocupa no leilão (múltipla); nenhuma = já opera com segurança';

-- O invariante "alerta acima do capital" em qa_invariantes() tem a régua de teto por faixa embutida
-- (VALUES ('ate_150k',200000),...). Faixa nova fora dessa lista some do invariante calada — o mesmo
-- teto de api/_curadoria.js (TETO_FAIXA), com a mesma folga de ~30%. Troca só esse trecho do corpo vigente.
do $mig$
declare d text; novo text;
begin
  select pg_get_functiondef(p.oid) into d
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'qa_invariantes';
  if d is null then raise exception 'qa_invariantes() não encontrada'; end if;
  if position($q$('ate_50k',65000)$q$ in d) > 0 then return; end if;  -- já aplicada
  novo := replace(d, $q$('ate_150k',200000)$q$, $q$('ate_50k',65000),('50_150k',200000),('ate_150k',200000)$q$);
  if novo = d then raise exception 'trecho da régua de capital não encontrado em qa_invariantes()'; end if;
  execute novo;
end
$mig$;
