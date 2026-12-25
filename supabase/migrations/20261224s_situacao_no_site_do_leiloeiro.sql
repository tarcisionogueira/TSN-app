-- SITUAÇÃO NO SITE DO LEILOEIRO (24/12, dono: "sinaliza como retirado ou suspenso").
-- Lote com data marcada que o leiloeiro retirou ou suspendeu segue no ar COM A MARCA, em vez de sumir. Quem grava é o
-- motor de coleta (scripts/lib/motor/runner.mjs) e quem limpa também, quando o site volta a oferecer o lote.
-- Só acrescenta: não apaga nem altera dado. APLICAR ANTES do deploy (a busca passa a pedir a coluna).
alter table public.imoveis_leilao add column if not exists situacao_site text
  check (situacao_site in ('retirado', 'suspenso'));
comment on column public.imoveis_leilao.situacao_site is
  'O que o site do leiloeiro diz de um lote com data por vir: retirado | suspenso. Nulo = oferecido normalmente.';

-- A view mascarada enumera as colunas: acrescenta a nova no FIM, mantendo o resto do corpo como está em produção.
do $$
declare
  v text := pg_get_viewdef('public.imoveis_leilao_mascarado'::regclass);
  n text;
begin
  if v ~ 'situacao_site' then return; end if;
  n := regexp_replace(v, 'i\.devedor_pode_quitar_ate\s+FROM', E'i.devedor_pode_quitar_ate,\n    i.situacao_site\n   FROM');
  if n = v then raise exception 'imoveis_leilao_mascarado mudou: acrescente situacao_site à mão'; end if;
  execute 'create or replace view public.imoveis_leilao_mascarado with (security_invoker = false) as ' || n;
end $$;
