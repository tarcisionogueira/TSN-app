-- 23/12 (dono): o consultor também inicia a reunião. O Google só começa a transcrever quando o anfitrião ou um
-- COANFITRIÃO entra; a sala é da conta do dono, então quem conduz precisa ser coanfitrião. Aqui fica quantos entraram
-- (número, sem e-mail) e o motivo quando o Google recusa. Nulo = ainda não tentado / tentar de novo.
alter table public.meet_salas
  add column if not exists coanfitrioes integer,
  add column if not exists coanfitrioes_erro text,
  add column if not exists coanfitrioes_tentativas integer not null default 0;
