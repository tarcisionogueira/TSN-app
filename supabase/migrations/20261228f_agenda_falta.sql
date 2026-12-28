-- 28/12 (dono: "não houve comparecimento do cliente"): a agenda não tinha onde registrar a falta; a reunião seguia "confirmada".
alter table public.agenda_avaliacao add column if not exists falta_em timestamptz;
comment on column public.agenda_avaliacao.falta_em is 'A pessoa não compareceu (marcado pela equipe em /api/agenda-reunioes, acao faltou). Zera quando o horário muda de dono.';

create or replace function public.agenda_zerar_confirmacao()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
begin
  if new.reservado_em is distinct from old.reservado_em then
    new.confirmar_status := null; new.confirmar_enviado_em := null; new.presenca_em := null; new.sem_resposta_aviso_em := null; new.falta_em := null;
  end if;
  return new;
end $function$;
