-- 16/12: link da agenda individual na IA do WhatsApp (só leads aquecidos com intenção de Assessoria),
-- válido até 24/12 18h BRT, independente do encontro de sábado.
update app_config set value = (value::jsonb || '{"agenda":"https://www.bidprobrasil.com.br/#/agendar","agenda_ate":"2026-12-24T21:00:00Z"}'::jsonb)::text
 where key = 'wa_encontro_assessoria';
-- Conciliação (dono 16/12): Daniel Machado e Instituto de Estudos -> 3.9 Outras receitas (aplicado por id no banco).
