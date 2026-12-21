-- HONORÁRIO DE ÊXITO POR FAIXAS (21/12, decisão do dono a partir da sugestão do Dr. Roberto Cajado).
-- Percentual cheio por faixa sobre o valor TOTAL arrematado; nunca abaixo do máximo da faixa anterior
-- (arrematar mais nunca custa menos); o honorário mínimo da configuração (R$ 7.000) segue valendo.
--   até 2 mi 10% · até 4 mi 9% · até 6 mi 8% · até 10 mi 7% · acima 6%
-- Mesma conta de src/utils/honorarioFaixas.js (honorarioExito). Só vale para arrematação registrada
-- DEPOIS desta migração: honorário já gravado não é recalculado (a trava só recalcula quando o valor
-- arrematado muda com o honorário pendente).

alter table public.config_honorarios add column if not exists faixas jsonb;
update public.config_honorarios
   set faixas = '[{"ate":2000000,"pct":10},{"ate":4000000,"pct":9},{"ate":6000000,"pct":8},{"ate":10000000,"pct":7},{"ate":null,"pct":6}]'::jsonb,
       atualizado_em = now()
 where id = 1;

create or replace function public.honorario_exito_valor(p_valor numeric) returns numeric
language plpgsql stable set search_path = '' as $$
declare cfg record; f jsonb; v numeric := greatest(coalesce(p_valor, 0), 0); piso numeric := 0; pct numeric;
begin
  -- aplica a regra_negocio 'honorario.exito_faixas' (tabela em config_honorarios.faixas)
  select total_pct, honorario_minimo, faixas into cfg from public.config_honorarios where id = 1;
  if cfg.faixas is null or jsonb_array_length(cfg.faixas) = 0 then
    return round(greatest(v * coalesce(cfg.total_pct, 10) / 100, coalesce(cfg.honorario_minimo, 7000)), 2);
  end if;
  for f in select value from jsonb_array_elements(cfg.faixas) loop
    if f->>'ate' is null or v <= (f->>'ate')::numeric then pct := (f->>'pct')::numeric; exit; end if;
    piso := (f->>'ate')::numeric * (f->>'pct')::numeric / 100;
  end loop;
  return round(greatest(v * pct / 100, piso, coalesce(cfg.honorario_minimo, 7000)), 2);
end $$;

-- a trava do cliente (20261005) passa a usar a mesma função
create or replace function public.arrematacoes_protege_honorarios()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if auth.role() = 'service_role' or public.app_role() in ('admin','analista') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.honorarios_status := 'pendente';
    new.honorarios_split  := null;
    new.honorarios_pago_em := null;
    new.honorarios_gateway_payment_id := null;
    new.honorarios_recibo_enviado_em := null;
    new.honorarios_valor := public.honorario_exito_valor(new.valor_arrematado);
  else
    new.honorarios_status := old.honorarios_status;
    new.honorarios_split  := old.honorarios_split;
    new.honorarios_pago_em := old.honorarios_pago_em;
    new.honorarios_gateway_payment_id := old.honorarios_gateway_payment_id;
    new.honorarios_recibo_enviado_em := old.honorarios_recibo_enviado_em;
    if old.honorarios_status = 'pendente' and new.valor_arrematado is distinct from old.valor_arrematado then
      new.honorarios_valor := public.honorario_exito_valor(new.valor_arrematado);
    elsif old.honorarios_status = 'pendente' then
      new.honorarios_valor := old.honorarios_valor;
    else
      new.valor_arrematado := old.valor_arrematado;
      new.honorarios_valor := old.honorarios_valor;
    end if;
  end if;
  return new;
end $function$;

-- regra de negócio registrada (CLAUDE.md 2b): quem aplica é honorario_exito_valor (trava) e a mesma conta em JS
insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('honorario.exito_faixas',
  '{"faixas":[{"ate":2000000,"pct":10},{"ate":4000000,"pct":9},{"ate":6000000,"pct":8},{"ate":10000000,"pct":7},{"ate":null,"pct":6}],"piso":"maximo_da_faixa_anterior","minimo":7000}'::jsonb,
  'Honorário de êxito da assessoria por faixa do valor arrematado (dono, 21/12): percentual cheio da faixa sobre o total, nunca abaixo do máximo da faixa anterior, mínimo R$ 7.000. Fonte da tabela: config_honorarios.faixas.',
  array['honorario_exito_valor'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true, atualizado_em = now();
