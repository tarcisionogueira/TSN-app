-- 14/12 (dono, print de Feira de Santana): o mesmo imóvel em dois cartões, "PGFN — Comprei" (venda direta,
-- R$ 2,25 mi) e "Grupo Lance" (judicial, R$ 4,5 mi). Conferido nas duas páginas: a do Grupo Lance manda o
-- comprador para o Comprei ("No link estão disponíveis todas as condições do negócio e a disputa de lances").
-- É UMA venda: a PGFN vende no Comprei e o leiloeiro credenciado divulga. Os R$ 4,5 mi do leiloeiro são a
-- "compra imediata" do Comprei; o mínimo por proposta é R$ 2,25 mi.
--
-- Duas causas:
--  1. A trava de gêmeos não segurava a supressão. `preservar_supressao_gemeo` só mantinha o lote escondido
--     quando a escrita repetia o mesmo motivo; os coletores que gravam `suprimido_motivo: null` + `ativo: true`
--     a cada rodada (scraper-puppeteer, globo, astavero, lgcorretor) religavam a cópia horas depois da
--     reconciliação diária. Em 14/12: 128 cópias já identificadas por gemeos_matricula_grupos() estavam no ar.
--     Agora: escrita de coletor (que sempre traz `atualizado_em` novo) não religa gêmeo. A reconciliação, que
--     não toca `atualizado_em`, continua podendo religar quando o grupo se desfaz.
--  2. Nenhuma regra juntava Comprei × leiloeiro sem matrícula dos dois lados (o Grupo Lance não traz matrícula;
--     o agrupamento por preço exige avaliação, que vem 0 no Grupo Lance).
--
-- Regra nova: anúncio vivo do Comprei × lote de leiloeiro na mesma cidade com o preço do Comprei (mínimo,
-- avaliação/compra imediata ou o dobro do mínimo) E (mesma matrícula, OU mesmo ponto geocodificado por
-- endereço com área até 5% diferente). Fica o COMPREI (é onde a venda acontece); os leiloeiros vão para a
-- lista `anunciado_em` dele, que a página do imóvel já mostra.

create or replace function public.preservar_supressao_gemeo()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if old.suprimido_motivo in ('gemeo_hasta', 'gemeo_mesma_fonte', 'segunda_praca_em_outro_anuncio', 'relistado',
                              'gemeo_entre_leiloeiros', 'gemeo_ljud', 'gemeo_matricula', 'gemeo_coanuncio', 'gemeo_comprei')
     and new.ativo
     and (new.suprimido_motivo is not distinct from old.suprimido_motivo
          -- coletor regravando o lote (motivo zerado + atualizado_em novo): continua gêmeo até a reconciliação dizer o contrário
          or (new.suprimido_motivo is null and new.atualizado_em is distinct from old.atualizado_em)) then
    new.ativo := false;
    new.suprimido_motivo := old.suprimido_motivo;
  end if;
  return new;
end $function$;

create or replace function public.gemeos_comprei_pares()
 returns table(comprei_id uuid, outro_id uuid, via text)
 language sql
 stable
 set search_path to 'public', 'pg_temp'
as $function$
  with c as materialized (
    select i.id, i.estado, i.cidade_norm, i.valor_minimo::numeric vm, nullif(i.valor_avaliacao, 0)::numeric va,
           nullif(i.area_m2, 0)::numeric ar,
           case when i.geocod_nivel = 'endereco' then round(i.latitude::numeric, 4) end la, round(i.longitude::numeric, 4) lo,
           nullif(ltrim(regexp_replace(coalesce(i.numero_matricula, ''), '\D', '', 'g'), '0'), '') mat
      from public.imoveis_leilao i
     where i.fonte = 'COMPREI'
       and (i.ativo or i.suprimido_motivo in ('gemeo_matricula', 'gemeo_entre_leiloeiros'))
       and (i.data_fim is null or i.data_fim >= (now() at time zone 'America/Sao_Paulo')::date)
       and coalesce(i.valor_minimo, 0) > 1000 and i.cidade_norm is not null and i.estado is not null
  ), o as materialized (
    select i.id, i.estado, i.cidade_norm, i.valor_minimo::numeric vm, nullif(i.area_m2, 0)::numeric ar,
           case when i.geocod_nivel = 'endereco' then round(i.latitude::numeric, 4) end la, round(i.longitude::numeric, 4) lo,
           nullif(ltrim(regexp_replace(coalesce(i.numero_matricula, ''), '\D', '', 'g'), '0'), '') mat
      from public.imoveis_leilao i
     where i.fonte not in ('COMPREI', 'CEF', 'caixa', 'HASTA', 'EDITAL_DJEN') and i.tipo is distinct from 'veiculo'
       and (i.ativo or i.suprimido_motivo in ('gemeo_comprei', 'gemeo_matricula', 'gemeo_entre_leiloeiros'))
       and coalesce(i.valor_minimo, 0) > 1000 and i.cidade_norm is not null
  )
  select c.id, o.id, case when c.mat is not null and c.mat = o.mat then 'matricula' else 'endereco' end
    from c join o on o.estado = c.estado and o.cidade_norm = c.cidade_norm
   where (abs(o.vm - c.vm) <= c.vm * 0.01 or abs(o.vm - 2 * c.vm) <= c.vm * 0.02 or abs(o.vm - coalesce(c.va, -1)) <= c.vm * 0.01)
     and ((c.mat is not null and length(c.mat) >= 3 and c.mat = o.mat)
          or (c.la is not null and o.la = c.la and o.lo = c.lo and c.ar is not null and o.ar between c.ar * 0.95 and c.ar * 1.05));
$function$;

create or replace function public.reconciliar_gemeos_comprei()
 returns jsonb
 language plpgsql
 set search_path to 'public', 'pg_temp'
as $function$
declare v_pares int := 0; v_sup int := 0; v_rea int := 0; v_princ int := 0; v_lista int := 0;
begin
  create temp table _gc on commit drop as select * from public.gemeos_comprei_pares();
  select count(*) into v_pares from _gc;

  -- o Comprei é o principal: se outra regra de gêmeos o tinha escondido atrás do leiloeiro, volta.
  update public.imoveis_leilao i set ativo = true, suprimido_motivo = null
   where i.id in (select comprei_id from _gc) and not i.ativo
     and i.suprimido_motivo in ('gemeo_matricula', 'gemeo_entre_leiloeiros');
  get diagnostics v_princ = row_count;

  update public.imoveis_leilao i set ativo = false, suprimido_motivo = 'gemeo_comprei'
   where i.id in (select outro_id from _gc)
     and (i.ativo or i.suprimido_motivo in ('gemeo_matricula', 'gemeo_entre_leiloeiros'));
  get diagnostics v_sup = row_count;

  update public.imoveis_leilao i set ativo = true, suprimido_motivo = null
   where i.suprimido_motivo = 'gemeo_comprei'
     and (i.data_fim is null or i.data_fim >= (now() at time zone 'America/Sao_Paulo')::date)
     and not exists (select 1 from _gc where _gc.outro_id = i.id);
  get diagnostics v_rea = row_count;

  update public.imoveis_leilao i set anunciado_em = x.lista
    from (select g.comprei_id, jsonb_agg(jsonb_build_object('id', o.id, 'fonte', o.fonte, 'leiloeiro', o.leiloeiro,
                   'data_leilao', o.data_leilao, 'url_lote', o.url_lote) order by o.leiloeiro) lista
            from (select distinct comprei_id, outro_id from _gc) g join public.imoveis_leilao o on o.id = g.outro_id
           group by g.comprei_id) x
   where i.id = x.comprei_id and i.anunciado_em is distinct from x.lista;
  get diagnostics v_lista = row_count;
  update public.imoveis_leilao i set anunciado_em = null
   where i.fonte = 'COMPREI' and i.anunciado_em is not null and not exists (select 1 from _gc where _gc.comprei_id = i.id);

  return jsonb_build_object('pares', v_pares, 'principais_religados', v_princ, 'suprimidos', v_sup,
                            'reativados', v_rea, 'listas', v_lista, 'em', now());
end $function$;

-- A lista `anunciado_em` do Comprei é escrita pela regra acima: a dos leiloeiros não pode zerá-la.
create or replace function public.reconciliar_gemeos_entre_leiloeiros()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare v_sup int := 0; v_rea int := 0; v_lista int := 0; v_grupos int := 0;
begin
  create temp table _g on commit drop as select * from public.gemeos_entre_leiloeiros_grupos();
  select count(distinct chave) into v_grupos from _g;

  update public.imoveis_leilao i
     set anunciado_em = x.lista
    from (select k.id, jsonb_agg(jsonb_build_object('id', o.id, 'fonte', o.fonte, 'leiloeiro', o.leiloeiro,
                   'data_leilao', o.data_leilao, 'url_lote', o.url_lote) order by o.data_fim nulls last) as lista
            from _g k join _g g2 on g2.chave = k.chave and g2.rn > 1
            join public.imoveis_leilao o on o.id = g2.id
           where k.rn = 1 group by k.id) x
   where i.id = x.id and i.anunciado_em is distinct from x.lista;
  get diagnostics v_lista = row_count;
  update public.imoveis_leilao i set anunciado_em = null
   where i.anunciado_em is not null and i.fonte <> 'COMPREI' and not exists (select 1 from _g where _g.id = i.id and _g.rn = 1);

  update public.imoveis_leilao i set ativo = false, suprimido_motivo = 'gemeo_entre_leiloeiros'
    from _g
   where i.id = _g.id and _g.rn > 1 and i.ativo and i.suprimido_motivo is null;
  get diagnostics v_sup = row_count;

  update public.imoveis_leilao i set ativo = true, suprimido_motivo = null
   where i.suprimido_motivo = 'gemeo_entre_leiloeiros'
     and (i.data_fim is null or i.data_fim >= (now() at time zone 'America/Sao_Paulo')::date)
     and not exists (select 1 from _g where _g.id = i.id and _g.rn > 1);
  get diagnostics v_rea = row_count;

  return jsonb_build_object('grupos', v_grupos, 'suprimidos', v_sup, 'reativados', v_rea, 'listas', v_lista, 'em', now());
end $function$;
