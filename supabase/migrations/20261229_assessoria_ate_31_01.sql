-- 29/12 (dono): a campanha da Assessoria segue em janeiro. Prorroga o lançamento que orienta a IA até 31/01/2027 e
-- alinha as perguntas ao que o dono decidiu em 28/12: reserva em pergunta aberta (sem citar R$ 100 mil antes da
-- resposta) e, para quem tem a reserva, aprender ou a equipe fazer. O bloco se declara acima das diretrizes, então o
-- texto antigo ("já tem R$ 100 mil ou mais") contrariava a regra nova.
update app_config set value = (
  select jsonb_agg(case when l->>'titulo' like 'Assessoria:%' then
    l || jsonb_build_object('fecha_em', '2027-02-01T02:59:00.000Z', 'oferta',
      replace(replace(replace(l->>'oferta',
        '3) quer comprar logo ou primeiro aprender sobre leilão; 4) já tem R$ 100 mil ou mais reservados para a compra.',
        '3) quanto tem de reserva para investir (pergunta aberta, sem citar R$ 100 mil antes da resposta); 4) se tem R$ 100 mil ou mais: quer aprender a fazer ou que a equipe faça por ela.'),
        'PREPARADA = R$ 100 mil ou mais e quer comprar logo:', 'PREPARADA = R$ 100 mil ou mais e quer que a equipe faça por ela:'),
        'QUER APRENDER, ou tem menos de R$ 100 mil: apresente', 'QUER APRENDER, ou tem menos de R$ 100 mil (diga que normalmente é o mínimo para participar e que há casos específicos com menos): apresente'))
    else l end order by n)::text
  from jsonb_array_elements(value::jsonb) with ordinality as t(l, n))
where key = 'wa_lancamentos';
