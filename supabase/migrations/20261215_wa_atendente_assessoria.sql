-- 15/12 (dono, "direto para mim"): quem confirma interesse na ASSESSORIA pelo WhatsApp vai para o dono, e não para o
-- atendente padrão. O id do perfil fica no banco (app_config), não no repositório. Trocar a pessoa = trocar este valor.
-- Lido por api/whatsapp-responder.js (escalada com motivo "interesse na Assessoria").
insert into public.app_config (key, value, updated_at)
select 'wa_atendente_assessoria', p.id::text, now()
  from public.perfis p
 where p.role = 'admin' and p.nome ilike 'Tarcisio%'
 order by p.created_at
 limit 1
on conflict (key) do nothing;
