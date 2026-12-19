-- 19/12 (#619, pedido do dono 12/12): RETROSPECTIVA DE PONTA A PONTA a cada marco do arremate.
-- O caso-aprendizado-cron já tira lição de cada documento/andamento/movimento NOVO (incremental). Faltava, em
-- cada marco (arrematado → registro → posse → concluído), reler o PROCESSO INTEIRO de uma vez e confrontar o que
-- o BidPro previu (relatórios, parecer) com o que aconteceu (prazos reais, custos lançados, cartório, autos).
-- O material sai desta função (testável em seco no banco); a IA e a gravação ficam em api/_caso-retrospectiva.js.
create table if not exists public.caso_retrospectiva (
  id uuid primary key default gen_random_uuid(),
  caso_id uuid not null references public.casos(id) on delete cascade,
  marco text not null check (marco in ('arrematado','registro','posse','concluido')),
  resumo text,
  previsto_real jsonb,
  licoes int not null default 0,
  gerado_em timestamptz not null default now(),
  unique (caso_id, marco)
);
alter table public.caso_retrospectiva enable row level security;
revoke all on public.caso_retrospectiva from anon, authenticated;
grant all on public.caso_retrospectiva to service_role;

-- Marco mais avançado já alcançado por caso arrematado, sem retrospectiva ainda. Um por vez (o mais antigo
-- esperando primeiro). Caso encerrado SEM arremate (status concluido sem arrematado_em) não entra.
create or replace function public.caso_retrospectiva_proximo()
returns table(caso_id uuid, marco text, marco_em timestamptz)
language sql stable security definer set search_path = public as $$
  with m as (
    select c.id,
      case when c.concluido_em is not null then 'concluido'
           when c.posse_em is not null then 'posse'
           when c.registro_em is not null then 'registro'
           else 'arrematado' end as marco,
      coalesce(c.concluido_em, c.posse_em, c.registro_em, c.arrematado_em) as marco_em
    from casos c
    where c.descartado_em is null
      and (c.arrematado_em is not null or exists (select 1 from arrematacoes a where a.caso_id = c.id))
  )
  select m.id, m.marco, m.marco_em from m
   where not exists (select 1 from caso_retrospectiva r where r.caso_id = m.id and r.marco = m.marco)
   order by m.marco_em nulls first
   limit 1;
$$;

create or replace function public.caso_retrospectiva_material(p_caso uuid)
returns jsonb
language sql stable security definer set search_path = public as $$
  with c as (select * from casos where id = p_caso),
  lote as (select i.* from imoveis_leilao i, c where i.id::text = c.imovel_id),
  nums as (
    select distinct regexp_replace(n, '\D', '', 'g') as n from (
      select numero_processo as n from lote
      union all select numero_processo from caso_andamentos where caso_id = p_caso
      union all select numero_processo from arrematacoes where caso_id = p_caso
    ) x where coalesce(n, '') <> ''
  ),
  arr as (select a.* from arrematados a, c where a.imovel_id = c.imovel_id)
  select jsonb_strip_nulls(jsonb_build_object(
    'caso', (select jsonb_build_object('endereco', c.imovel_endereco, 'valor', c.imovel_valor, 'tipo_leilao', c.tipo_leilao,
              'etapa', c.status_etapa, 'iniciado_em', c.iniciado_em::date, 'arrematado_em', c.arrematado_em::date,
              'registro_em', c.registro_em::date, 'posse_em', c.posse_em::date, 'concluido_em', c.concluido_em::date,
              'dias_arremate_registro', (c.registro_em::date - c.arrematado_em::date),
              'dias_arremate_posse', (c.posse_em::date - c.arrematado_em::date),
              'dias_arremate_conclusao', (c.concluido_em::date - c.arrematado_em::date),
              'dias_ate_hoje', (current_date - c.arrematado_em::date)) from c),
    'lote', (select jsonb_build_object('uf', l.estado, 'cidade', l.cidade, 'modalidade', l.modalidade, 'fonte', l.fonte,
              'tipo', l.tipo, 'avaliacao', l.valor_avaliacao, 'lance_minimo', l.valor_minimo) from lote l),
    'documental', (select jsonb_build_object('gerado', d.updated_at::date, 'nivelRisco', d.result->'nivelRisco',
              'confianca', d.result->'confianca', 'riscos', d.result->'riscos', 'pendencias', d.result->'pendencias',
              'pontosAtencao', d.result->'pontosAtencao', 'parecer', left(d.result->>'parecer', 6000))
              from analises_documental d, c where d.imovel_id = c.imovel_id and d.status = 'concluida'
              order by (d.user_id = c.cliente_id) desc, d.updated_at desc limit 1),
    'mercadologico', (select jsonb_build_object('gerado', m.updated_at::date, 'valorMercado', m.result->'valorMercado',
              'valorAvaliacao', m.result->'valorAvaliacao', 'valorLocacao', m.result->'valorLocacao', 'veredito', m.result->'veredito')
              from analises_mercado m, c where m.imovel_id = c.imovel_id and m.status = 'concluida'
              order by (m.user_id = c.cliente_id) desc, m.updated_at desc limit 1),
    'parecer_externo', (select jsonb_agg(jsonb_build_object('em', p.recebido_em::date, 'veredito', p.veredito, 'resumo', left(p.resumo, 1500)))
              from parecer_externo p, c where p.imovel_id = c.imovel_id),
    'parecer_juridico_x_ia', (select jsonb_agg(jsonb_build_object('fonte', j.fonte, 'campo', j.campo, 'ia', left(j.valor_ia, 300), 'advogado', left(j.valor_advogado, 400)) order by j.criado_em)
              from juridico_aprendizado j where j.caso_id = p_caso and j.fonte in ('devolutiva', 'parecer_pre_leilao')),
    'documentos', (select jsonb_agg(jsonb_build_object('data', coalesce(d.data_documento, d.criado_em::date), 'tipo', d.tipo, 'titulo', d.titulo, 'resumo', left(d.resumo, 500)) order by coalesce(d.data_documento, d.criado_em::date))
              from caso_documentos d where d.caso_id = p_caso and coalesce(d.grupo, '') <> 'outro'),
    'andamentos', (select jsonb_agg(jsonb_build_object('data', coalesce(a.data_evento, a.criado_em::date), 'etapa', a.etapa, 'obs', left(a.observacao, 500)) order by coalesce(a.data_evento, a.criado_em::date))
              from caso_andamentos a where a.caso_id = p_caso and a.etapa not ilike 'Encerrado sem an%'),
    'movimentos', (select jsonb_agg(x order by x->>'data') from (
              select jsonb_build_object('data', pm.data, 'descricao', left(pm.descricao, 250), 'risco', pm.risco) x
                from processo_movimentos pm where regexp_replace(pm.numero_processo, '\D', '', 'g') in (select n from nums)
               order by pm.data desc limit 120) q),
    'autos', (select jsonb_agg(jsonb_build_object('lido_em', a.lido_em::date, 'linha_tempo', a.linha_tempo, 'licoes', a.licoes))
              from caso_autos_leitura a where a.caso_id = p_caso and a.status = 'lido'),
    'arrematacao', (select jsonb_agg(jsonb_build_object('valor', a.valor_arrematado, 'data_leilao', a.data_leilao, 'status', a.status,
              'honorarios', a.honorarios_valor, 'honorarios_status', a.honorarios_status)) from arrematacoes a where a.caso_id = p_caso),
    'operacao', (select jsonb_agg(jsonb_build_object('status', a.status, 'valor_arrematacao', a.valor_arrematacao, 'data', a.data_arrematacao,
              'destino', a.destino, 'revenda_valor', a.revenda_valor, 'revenda_data', a.revenda_data, 'aluguel', a.aluguel_valor,
              'lancamentos', (select jsonb_agg(jsonb_build_object('data', l.data, 'tipo', l.tipo, 'categoria', l.categoria, 'descricao', left(l.descricao, 160), 'valor', l.valor) order by l.data)
                                from arrematado_lancamentos l where l.arrematado_id = a.id))) from arr a),
    'cartorio', (select jsonb_agg(jsonb_build_object('servico', s.servico_nome, 'cartorio', s.cartorio, 'status', s.status,
              'protocolado_em', s.protocolado_em::date, 'registrado_em', s.registrado_em::date,
              'parcelas', (select jsonb_agg(jsonb_build_object('rotulo', p.rotulo, 'valor', p.valor, 'status', p.status, 'paga_em', p.paga_em::date, 'custas', p.custas) order by p.ordem)
                             from servicos_cartorio_parcelas p where p.servico_id = s.id)))
              from servicos_cartorio s where s.caso_id = p_caso),
    'previsto_x_realizado', (select jsonb_build_object('previsto', a.previsto, 'realizado', a.realizado, 'assertividade', a.assertividade)
              from arremate_aprendizado a, c where a.caso_id = p_caso or a.imovel_id = c.imovel_id limit 1),
    'retrospectivas_anteriores', (select jsonb_agg(jsonb_build_object('marco', r.marco, 'em', r.gerado_em::date, 'resumo', left(r.resumo, 800)) order by r.gerado_em)
              from caso_retrospectiva r where r.caso_id = p_caso)
  ));
$$;
revoke all on function public.caso_retrospectiva_proximo() from public, anon, authenticated;
revoke all on function public.caso_retrospectiva_material(uuid) from public, anon, authenticated;
grant execute on function public.caso_retrospectiva_proximo() to service_role;
grant execute on function public.caso_retrospectiva_material(uuid) to service_role;
