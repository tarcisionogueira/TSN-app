-- Lote com VÁRIOS IMÓVEIS (05/12, dono): o Freitas 8177 lote 5 vende uma casa em Santana de Parnaíba E um escritório
-- no Alphaville por R$ 4 mi, num lance só. O parser pegou o 1º tipo/cidade/área e a ficha dizia "Casa - Santana de
-- Parnaíba/SP · 530,65 m² · R$ 4.008.372" com a foto do prédio do escritório — lance do conjunto lido como preço da casa.
-- Nenhum coletor conhecia o conceito. Detecção num ponto só (gatilho), valendo para todas as fontes, presentes e futuras.
--
-- Critério (rodado em seco no acervo ativo em 05/12: 45 lotes, 45 corretos): o anúncio DECLARA a quantidade —
-- "02 imóveis:", "Lote c/ dois imóveis", "Três Terrenos", "Quirinópolis/GO - 3 Imóveis", "Cota parte de 2 imóveis" —
-- no começo do título ou da descrição (ou depois de " - "). De propósito NÃO conta "2 casas"/"3 salas"/"unidades":
-- medido, quase sempre é UMA matrícula com várias construções (ou cômodos), e o selo mentiria.
-- Nulo = um imóvel (ou não declarado). Só grava quando > 1.

-- Aplicado em 3 etapas (h · i · j): a 1ª tentativa numa transação só deu DEADLOCK com uma leitura da ficha (o ALTER
-- segurava a tabela, a leitura segurava a view). Cada etapa com lock_timeout curto.
set local lock_timeout = '5s';

create or replace function public.imovel_qtd_declarada(p_titulo text, p_descricao text)
 returns smallint
 language sql
 immutable parallel safe
 set search_path to 'pg_catalog'
as $function$
  with s(x) as (select unnest(array[lower(coalesce(p_titulo,'')), lower(left(coalesce(p_descricao,''),300))])),
  m as (
    select substring(x from '(?:^|\s-\s|^\W*lote\s+(?:c/|com)\s+|(?:cota\s+parte|parte\s+ideal|direitos)\s+(?:de|sobre)\s+)\W*(0?[2-9]|1[0-9]|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove|dez)\s+(?:im[oó]veis|terrenos|lotes\s+de\s+terreno)\M') n
      from s)
  select max(case n when 'dois' then 2 when 'duas' then 2 when 'três' then 3 when 'tres' then 3
                    when 'quatro' then 4 when 'cinco' then 5 when 'seis' then 6 when 'sete' then 7
                    when 'oito' then 8 when 'nove' then 9 when 'dez' then 10 else n::int end)::smallint
    from m where n is not null
$function$;

alter table public.imoveis_leilao add column if not exists qtd_imoveis smallint;
comment on column public.imoveis_leilao.qtd_imoveis is
  'Quantos imóveis o lote vende num lance só, quando o anúncio declara (>1). Nulo = um. Preenchido pelo gatilho trg_imovel_qtd_imoveis.';

create or replace function public.trg_imovel_qtd_imoveis()
 returns trigger
 language plpgsql
 set search_path to 'public', 'pg_catalog'
as $function$
declare q smallint;
begin
  q := public.imovel_qtd_declarada(new.titulo, new.descricao);
  new.qtd_imoveis := case when q > 1 then q end;
  return new;
end;
$function$;

create or replace trigger trg_imovel_qtd_imoveis
  before insert or update of titulo, descricao on public.imoveis_leilao
  for each row execute function public.trg_imovel_qtd_imoveis();

-- ── etapa j (20261205j_qtd_imoveis_backfill) ──
-- Backfill: só o acervo ativo (o inativo não aparece em tela; se reativar, o gatilho cobre). ~45 linhas.
update public.imoveis_leilao i
   set qtd_imoveis = q.q
  from (select id, public.imovel_qtd_declarada(titulo, descricao) q from public.imoveis_leilao where ativo) q
 where q.id = i.id and q.q > 1 and i.qtd_imoveis is distinct from q.q;

-- ── etapa i (20261205i_qtd_imoveis_view_backfill) ──
-- A ficha lê a view mascarada: acrescenta a coluna NO FIM, a partir da definição VIVA (copiar 5 KB à mão é o jeito
-- de a migração devolver uma versão velha da view). Não é dado sensível: não passa pelo pode_ver_leiloeiro().
do $$
declare d text;
begin
  d := pg_get_viewdef('public.imoveis_leilao_mascarado'::regclass, true);
  if position('qtd_imoveis' in d) = 0 then
    d := rtrim(d, E'; \n');
    d := regexp_replace(d, '\s+FROM imoveis_leilao i\s', E',\n    i.qtd_imoveis\n   FROM imoveis_leilao i\n     ');
    if position('i.qtd_imoveis' in d) = 0 then
      raise exception 'view imoveis_leilao_mascarado: não achei o FROM para acrescentar qtd_imoveis';
    end if;
    execute 'create or replace view public.imoveis_leilao_mascarado with (security_invoker = false) as ' || d;
  end if;
end $$;
