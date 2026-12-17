-- 17/12 (madrugada): os catálogos de VEÍCULOS dos tenants Soleon caíram no mesmo instante do de imóveis
-- (16/12 ~14h, "catálogo de veículos não abriu"). Mesma causa (desafio anti-robô da plataforma), mesma decisão:
-- não contornar. Pendência #723.
insert into fonte_regressao_explicada (fonte, motivo, explicacao, explicado_ate)
select f, 'zerou', 'Plataforma Soleon: o catálogo de veículos parou junto com o de imóveis em 16/12 ~14h (desafio anti-bot nos 108 tenants). Parser intacto; decisão do dono: não contornar. Caminho: feed/liberação da Soleon (pendência #723).', date '2026-12-24'
  from unnest(array['CERULI_VEICULOS','PURCENA_VEICULOS','GOLDLEILOES_VEICULOS','ISAIAS_VEICULOS','VEGAS_VEICULOS',
                    'APICE_VEICULOS','FERREIRALEIL_VEICULOS','CALIL_VEICULOS']) f
on conflict (fonte) do update set motivo = excluded.motivo, explicacao = excluded.explicacao,
  explicado_em = now(), explicado_ate = excluded.explicado_ate;
