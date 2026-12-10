-- 10/12 (dono): etiqueta de temperatura do lead na conversa — quente, morno ou frio.
-- A IA do WhatsApp classifica sozinha a cada resposta (campo `temperatura` da linha [[PERFIL]]);
-- o operador pode trocar na tela de Atendimento quando validar na conversa. Depois da troca
-- manual (`temperatura_origem = 'operador'`) a IA NÃO sobrescreve mais: quem conversou decide.
alter table public.chamados
  add column if not exists temperatura text,
  add column if not exists temperatura_origem text,
  add column if not exists temperatura_em timestamptz;

do $$ begin
  alter table public.chamados add constraint chamados_temperatura_check
    check (temperatura is null or temperatura in ('quente','morno','frio'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.chamados add constraint chamados_temperatura_origem_check
    check (temperatura_origem is null or temperatura_origem in ('ia','operador'));
exception when duplicate_object then null; end $$;

comment on column public.chamados.temperatura is 'Temperatura do lead: quente | morno | frio (IA classifica; operador pode trocar).';
comment on column public.chamados.temperatura_origem is 'ia = classificada pela IA; operador = trocada à mão (a IA não sobrescreve).';
