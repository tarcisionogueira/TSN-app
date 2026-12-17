-- Contratação AVULSA de assessoria (17/12, dono): o cliente não tem conta no sistema e não recebe
-- e-mail/notificação, mas a operação precisa aparecer em /assessorados para a equipe operar.
-- casos.cliente_id fica NULL (perfis.id exige auth.users) e o nome do contratante mora aqui.
-- Nomes ficam só no banco (repositório público).
alter table public.casos add column if not exists cliente_avulso_nome text;
comment on column public.casos.cliente_avulso_nome is
  'Contratante sem conta (assessoria avulsa). cliente_id NULL; sem e-mail ao cliente; aparece em /assessorados.';
