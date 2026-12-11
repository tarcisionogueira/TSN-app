-- TEMPERATURA DO LEAD POR INTERAÇÃO (11/12, dono): "Quente é aquele que está interagindo, que está respondendo as
-- perguntas. Morno e frio têm que ter classificações adequadas, condizentes, para a gente ter noção de com quem está
-- falando."
--
-- Até aqui a etiqueta vinha SÓ da IA (linha [[PERFIL: ... temperatura=]]), medindo "quão perto de comprar" — e nunca
-- esfriava: quem respondeu uma vez e sumiu continuava 🔥 para sempre, porque a IA só reclassifica quando a pessoa
-- escreve. Em 11/12: 6 de 8 chamados do WhatsApp estavam "quente", 4 deles com 1 ou 2 mensagens da pessoa.
--
-- Regra única, no servidor, pela conversa (mensagens `autor_tipo='cliente'`):
--   ❄️ FRIO   — nunca respondeu; OU sem responder há mais de 7 dias; OU pediu para não receber mensagens.
--   🔥 QUENTE — respondeu nas últimas 48 h e já mandou 2+ mensagens (está conversando, respondendo as perguntas);
--               OU, respondendo nos últimos 7 dias, a IA viu intenção de compra (pediu preço, link, pagamento).
--   🌤️ MORNO  — o resto: respondeu, mas só uma vez até agora, ou parou de responder há 2 a 7 dias.
-- A marcação MANUAL do atendente prevalece por 7 dias (depois a regra volta a mandar, para não ficar 🔥 eterno).
-- A leitura da IA continua existindo, mas como SINAL de intenção (`temperatura_ia`), não como a etiqueta.

alter table public.chamados add column if not exists temperatura_ia text;
alter table public.chamados add column if not exists temperatura_motivo text;
comment on column public.chamados.temperatura_ia is 'Intenção de compra lida pela IA (quente/morno/frio). Sinal de entrada da regra; a etiqueta é `temperatura`.';
comment on column public.chamados.temperatura_motivo is 'Por que o chamado está com essa temperatura, em português (regra chamado_temperatura_atualizar).';

create or replace function public.chamado_temperatura_calcular(p_chamado uuid)
returns table (temperatura text, motivo text)
language sql stable
set search_path = public
as $$
  with m as (
    select count(*) filter (where autor_tipo = 'cliente') as n,
           max(criado_em) filter (where autor_tipo = 'cliente') as ult
      from chamados_mensagens where chamado_id = p_chamado
  ), c as (
    -- Antes da primeira passada, o sinal da IA ainda está em `temperatura` (era ela quem gravava a etiqueta).
    select coalesce(ch.temperatura_ia, case when ch.temperatura_motivo is null and coalesce(ch.temperatura_origem, 'ia') = 'ia'
                                            then ch.temperatura end) as temperatura_ia,
           exists (select 1 from wa_conversas w where w.chamado_id = ch.id and w.optout_em is not null) as optout
      from chamados ch where ch.id = p_chamado
  ), d as (
    select m.n, m.ult, c.temperatura_ia, c.optout,
           extract(epoch from (now() - m.ult)) / 3600.0 as horas
      from m, c
  )
  select case
           when optout then 'frio'
           when n = 0 then 'frio'
           when horas > 168 then 'frio'
           when horas <= 48 and n >= 2 then 'quente'
           when temperatura_ia = 'quente' then 'quente'
           else 'morno'
         end,
         case
           when optout then 'Pediu para não receber mensagens.'
           when n = 0 then 'Ainda não respondeu.'
           when horas > 168 then format('Sem responder há %s dias.', floor(horas / 24)::int)
           when horas <= 48 and n >= 2 then format('Está conversando: %s mensagens, a última há %s.', n,
                  case when horas < 1 then 'menos de 1 h' when horas < 24 then floor(horas)::int || ' h' else floor(horas / 24)::int || ' dia(s)' end)
           when temperatura_ia = 'quente' then 'Pediu preço, link ou pagamento (lido pela IA) e respondeu nesta semana.'
           when n = 1 and horas <= 48 then 'Respondeu uma vez; ainda não engatou a conversa.'
           else format('Parou de responder há %s dia(s).', greatest(floor(horas / 24)::int, 2))
         end
    from d;
$$;

-- Recalcula e grava. p_chamado nulo = todos os chamados não finalizados (o cron do WhatsApp chama de 5 em 5 min).
-- Marcação manual (`temperatura_origem='operador'`) é respeitada por 7 dias. Só grava o que mudou.
create or replace function public.chamado_temperatura_atualizar(p_chamado uuid default null)
returns table (chamado_id uuid, antes text, depois text, motivo text)
language plpgsql
set search_path = public
as $$
begin
  if not exists (select 1 from regra_negocio where chave = 'atendimento.temperatura_lead' and ativo) then
    return;
  end if;
  return query
  with alvo as (
    select ch.id, ch.temperatura as antes, r.temperatura as depois, r.motivo
      from chamados ch
      cross join lateral public.chamado_temperatura_calcular(ch.id) r
     where (p_chamado is null and ch.status <> 'finalizado' or ch.id = p_chamado)
       -- Só conversa de LEAD (WhatsApp/Instagram). No seco de 11/12, sem este filtro, ~190 chamados do app (o
       -- "Como está sendo sua experiência?" automático, análises) ganhariam ❄️ — ruído, não lead.
       and (ch.canal = 'whatsapp' or exists (select 1 from chamados_mensagens mm
                                              where mm.chamado_id = ch.id and mm.canal in ('whatsapp', 'instagram')))
       -- coalesce: com origem/data nulas, o `not (...)` dava NULL e o chamado nunca classificado ficava de fora (seco de 11/12)
       and not (coalesce(ch.temperatura_origem, '') = 'operador'
                and coalesce(ch.temperatura_em, '-infinity'::timestamptz) > now() - interval '7 days')
  ), gravado as (
    update chamados ch
       set temperatura = a.depois, temperatura_motivo = a.motivo, temperatura_origem = 'ia',
           -- primeira passada: guarda a leitura antiga da IA como sinal antes de a etiqueta ser trocada
           temperatura_ia = coalesce(ch.temperatura_ia, case when ch.temperatura_motivo is null and coalesce(ch.temperatura_origem, 'ia') = 'ia'
                                                             then ch.temperatura end),
           temperatura_em = case when ch.temperatura is distinct from a.depois then now() else ch.temperatura_em end
      from alvo a
     where ch.id = a.id
       and (ch.temperatura is distinct from a.depois or ch.temperatura_motivo is distinct from a.motivo
            or ch.temperatura_origem is distinct from 'ia')
    returning ch.id
  )
  select a.id, a.antes, a.depois, a.motivo from alvo a join gravado g on g.id = a.id;
end;
$$;

insert into public.regra_negocio (chave, valor, descricao, aplicada_por, ativo)
values ('atendimento.temperatura_lead',
        '{"quente":"respondeu nas ultimas 48h com 2+ mensagens, ou intencao de compra lida pela IA e respondeu em 7 dias","morno":"respondeu so uma vez ou parou ha 2-7 dias","frio":"nunca respondeu, calado ha mais de 7 dias ou opt-out","manual_vale_dias":7}'::jsonb,
        'Temperatura do lead no Atendimento pela interação real na conversa (dono, 11/12). Manual do atendente vale 7 dias.',
        array['chamado_temperatura_atualizar'], true)
on conflict (chave) do update set valor = excluded.valor, descricao = excluded.descricao,
  aplicada_por = excluded.aplicada_por, ativo = true;
