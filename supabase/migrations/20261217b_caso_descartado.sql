-- Caso DESCARTADO (17/12, dono): "em caso de declínio da operação sinalizo e será descartada a operação".
-- Etapa própria (e não só uma coluna) porque os crons e as listas do caso filtram por `status_etapa in (...)`:
-- um caso descartado sai de todos eles sem ninguém precisar lembrar de excluir — acompanhamento ao jurídico,
-- lembretes, SLA, projeção. A trigger guarda a etapa de antes, para "Reabrir" voltar ao ponto certo.

alter table public.casos add column if not exists descartado_em timestamptz;
alter table public.casos add column if not exists descartado_motivo text;
alter table public.casos add column if not exists etapa_antes_descarte text;
comment on column public.casos.descartado_em is 'Quando a operação foi declinada (status_etapa = descartado). Limpa ao reabrir.';
comment on column public.casos.etapa_antes_descarte is 'Etapa em que o caso estava ao ser descartado — destino do botão Reabrir.';

alter table public.casos drop constraint if exists casos_status_etapa_check;
alter table public.casos add constraint casos_status_etapa_check check (status_etapa = any (array[
  'analise_solicitada','analises_prontas','reuniao_agendada','reuniao_realizada','juridico_solicitado',
  'juridico_concluido','segunda_reuniao','arrematado','honorarios_pagos','procuracao_assinada',
  'pos_arrematacao','concluido','descartado']));

create or replace function public.casos_carimbar_transicoes()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  new.updated_at := now();

  if new.status_etapa is distinct from old.status_etapa then
    if new.status_etapa = 'juridico_solicitado' and new.juridico_enviado_em is null then
      new.juridico_enviado_em := now();
    end if;
    if new.status_etapa in ('arrematado','honorarios_pagos','procuracao_assinada','pos_arrematacao')
       and new.arrematado_em is null then
      new.arrematado_em := now();
    end if;
    if new.status_etapa = 'concluido' then
      if new.concluido_em is null then new.concluido_em := now(); end if;
    elsif old.status_etapa = 'concluido' then
      new.concluido_em := null;
    end if;
    -- 17/12: descarte da operação (declínio). Guarda a etapa anterior e carimba; reabrir limpa.
    if new.status_etapa = 'descartado' then
      new.descartado_em := coalesce(new.descartado_em, now());
      new.etapa_antes_descarte := coalesce(old.status_etapa, 'analise_solicitada');
    elsif old.status_etapa = 'descartado' then
      new.descartado_em := null;
    end if;
  end if;
  return new;
end;
$function$;
