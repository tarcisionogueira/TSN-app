-- 18/12 (dono): ACORDO DE HONORÁRIO POR CASO. A regra geral do veículo continua sendo
-- regra_negocio['assessoria_veiculo.honorario'] (5%, mínimo R$ 2.000 por veículo). Um caso pode ter um
-- acordo próprio combinado com o cliente (ex.: Marcos Araujo, Montanas de 18/12: 5% SEM mínimo).
-- honorario_acordo_pct / honorario_acordo_minimo NULOS = vale a regra. Só a equipe edita (RLS do caso).
alter table public.veiculo_casos
  add column if not exists honorario_acordo_pct numeric check (honorario_acordo_pct is null or (honorario_acordo_pct > 0 and honorario_acordo_pct <= 100)),
  add column if not exists honorario_acordo_minimo numeric check (honorario_acordo_minimo is null or honorario_acordo_minimo >= 0),
  add column if not exists honorario_acordo_motivo text;

create or replace function public.veiculo_casos_antes()
 returns trigger language plpgsql set search_path to 'public' as $function$
begin
  new.atualizado_em := now();
  if tg_op = 'INSERT' or new.etapa is distinct from old.etapa then new.etapa_em := now(); end if;
  if new.assessoria then
    if new.honorario_status = 'nao_se_aplica' then new.honorario_status := 'pendente'; end if;
    if new.honorario_status not in ('pago', 'isento') then
      if new.honorario_acordo_pct is not null then
        -- acordo do caso: % próprio; mínimo próprio (nulo = sem mínimo)
        new.honorario_pct := new.honorario_acordo_pct;
        new.honorario_minimo := coalesce(new.honorario_acordo_minimo, 0);
        new.honorario_valor := case when coalesce(new.valor_arremate, 0) > 0
          then greatest(round(new.valor_arremate * new.honorario_pct / 100, 2), new.honorario_minimo) end;
      else
        select (valor->>'pct')::numeric, (valor->>'minimo')::numeric into new.honorario_pct, new.honorario_minimo
          from public.regra_negocio where chave = 'assessoria_veiculo.honorario' and ativo;
        new.honorario_valor := public.veiculo_honorario(new.valor_arremate);
      end if;
    end if;
  else
    new.honorario_status := 'nao_se_aplica';
    new.honorario_valor := null; new.honorario_pct := null; new.honorario_minimo := null;
  end if;
  return new;
end $function$;
