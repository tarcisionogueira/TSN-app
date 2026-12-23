-- 22/12 (noite), dono: a sala do Hotwebinar de 23 e 24/12 é a MESMA de 22/12, com o mesmo link (inclusive
-- data_palestra=22122026, decisão do dono). Até aqui `wa_sala_palestra` ainda apontava para as sessões de 16 e 17/12,
-- então a IA não tinha link de sala para as transmissões desta semana.
-- Endereço completo (não o cutt.ly) para os UTMs do link individual (/palestra/<codigo>) chegarem ao relatório.
-- `novos_desde` = 21/12, quando as campanhas da semana voltaram a rodar: recebe quem chegou pelo anúncio desde então
-- ou pediu o link (filtroReplay). O link sai 10 min antes de cada sessão (salaAberta).
insert into public.app_config (key, value) values ('wa_sala_palestra', jsonb_build_object(
  'sala', 'https://lucreantesdearrematar.applive.com.br/acelerar_patrimonio/?data_palestra=22122026&direct=1',
  'marca', 'lancamento:sala-2324dez',
  'titulo', 'Como ficar pronto para arrematar em 7 dias',
  'publico', 'replay',
  'sessoes', jsonb_build_array('2026-12-23T23:00:00Z', '2026-12-24T23:00:00Z'),
  'novos_desde', '2026-12-21T03:00:00Z'
)::text)
on conflict (key) do update set value = excluded.value;
