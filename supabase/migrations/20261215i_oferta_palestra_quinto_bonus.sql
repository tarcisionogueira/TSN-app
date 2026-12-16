-- Dono, 15/12: acesso vitalício às aulas, suporte pelo WhatsApp com o Romualdo, 5º bônus na oferta, e nova transmissão
-- da palestra nesta semana com link individual (o convite ao grupo para de sair). Aplicada em 15/12.
update public.cursos_admin set ficha_ia =
  replace(replace(replace(left(ficha_ia, position('Ainda sem definição confirmada:' in ficha_ia) - 1),
    'Os 90 dias são da plataforma, não das aulas.', 'Os 90 dias são da plataforma: o acesso às aulas é vitalício.'),
    'Guia das Primeiras 48 Horas após a arrematação e dois encontros ao vivo com o Tarcísio para analisar oportunidades reais.',
    'Guia das Primeiras 48 Horas após a arrematação, dois encontros ao vivo com o Tarcísio para analisar oportunidades reais e uma aula especial sobre arrematar em parceria e prestar assessoria a investidores (5 bônus, sem custo adicional).'),
    'A data dos bônus', 'A data de entrega dos bônus')
  || E'Acesso: vitalício às aulas do treinamento.\nSuporte ao aluno: pelo WhatsApp, com o Romualdo, da equipe. Tira dúvidas do treinamento; não é análise individual de edital nem de imóvel, que é o serviço da Assessoria.\nAinda sem definição: o total de horas. Se perguntarem, diga isso com franqueza, sem desviar da pergunta.'
where slug = 'ppa7d' and position('Ainda sem definição confirmada:' in ficha_ia) > 0;

update public.produto_oferta_campanha
   set inclui = inclui || '["Bônus 5: aula especial sobre arrematar em parceria e prestar assessoria a investidores"]'::jsonb
 where codigo = 'PALESTRA-PPA7D' and inclui::text not like '%Bônus 5%';

update public.app_config set updated_at = now(), value = (
  select jsonb_agg(case when l->>'data' = '2026-12-15T23:00:00.000Z' then (l - 'grupo') || jsonb_build_object(
    'grupo_anterior', coalesce(l->>'grupo', l->>'grupo_anterior'),
    'oferta', replace(replace(replace(regexp_replace(l->>'oferta', 'ANTES da palestra:.*?DEPOIS da palestra \(de 15/12 às 21h até 19/12 às 23h59\), a condição especial:', 'A palestra ao vivo já aconteceu (15/12). Vale até 19/12 às 23h59 a condição especial:'),
      'e 4 bônus:', 'acesso vitalício às aulas e 5 bônus:'),
      'Guia das Primeiras 48 Horas Após a Arrematação; e dois encontros ao vivo de análise de oportunidades reais com o Tarcísio.',
      'Guia das Primeiras 48 Horas Após a Arrematação; dois encontros ao vivo de análise de oportunidades reais com o Tarcísio; e aula especial sobre arrematar em parceria e prestar assessoria a investidores.'),
      'confirme em uma mensagem só, já com o link do grupo.', 'confirme em uma mensagem só.')) else l end)::text
  from jsonb_array_elements(value::jsonb) l) where key = 'wa_lancamentos';

-- `quando` vazio = dia a confirmar (o Romualdo confirma). Ex.: "nesta quinta, 17/12, às 20h".
insert into public.app_config (key, value) values ('wa_replay',
  '{"ativo":true,"marca":"lancamento:replay-dez26","quando":"","novos_desde":"2026-12-16T00:00:00Z","ate":"2026-12-20T02:59:00Z"}')
on conflict (key) do nothing;
