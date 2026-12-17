-- 17/12: 108 tenants Soleon falhando na listagem /lotes/imovel (desafio anti-bot, pendência #723).
-- Explicação de 7 dias para tirar o ruído de fonte_regressao_pendente(); volta sozinha se não renovar.
insert into fonte_regressao_explicada (fonte, motivo, explicacao, explicado_ate)
select f.fonte, coalesce(p.motivo, 'zerou'),
 'Plataforma Soleon: desafio anti-bot na listagem /lotes/imovel desde 16/12 ~14h (108 tenants de uma vez). Parser intacto; decisao do dono: nao contornar desafio. Caminho: pedir feed/liberacao a Soleon (pendencia #723).',
 now() + interval '7 days'
from (select distinct fonte from fonte_saude where executado_em > now()-interval '24 hours' and status='falhou' and motivo ilike '%/lotes/imovel%') f
left join lateral (select motivo from public.fonte_regressao_pendente() x where x.fonte=f.fonte limit 1) p on true
on conflict (fonte) do update set motivo=excluded.motivo, explicacao=excluded.explicacao, explicado_em=now(), explicado_ate=excluded.explicado_ate;
