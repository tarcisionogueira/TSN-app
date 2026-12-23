-- NOVA TELA INÍCIO (23/12, dono aprovou o plano da arena): fila "Precisa de você" com nome e motivo, quatro blocos
-- (Dinheiro, Pessoas, Território, Sistema) e a FOTOGRAFIA MENSAL dos indicadores.
--
-- Três regras que valem para tudo aqui:
--  · leitura que falha vira "não medido" (null + motivo), nunca zero;
--  · dinheiro = VENDA PAGA. mp_pagamentos com origem 'terceiro' fica de fora: é a conta pessoal/despesas (Anthropic,
--    anúncios, compras no Mercado Livre), e somar tudo misturava gasto com receita;
--  · a tela e a fotografia leem a MESMA função, então o número demonstrado é o número que o dono viu.

-- As funções de apoio são SECURITY INVOKER de propósito: chamadas direto pela API rodam com a permissão (e a RLS) de quem
-- chamou; só dentro das RPCs admin_* (que conferem is_admin) ou do servidor elas enxergam a base inteira.

-- ── Apoio ────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.contas_fora_da_conta() returns setof uuid
language sql stable security invoker set search_path to 'public' as $$
  -- equipe e contas de teste: não são cliente, venda nem pendência
  select (e->>'id')::uuid from app_config, jsonb_array_elements(value::jsonb) e where key = 'contas_teste'
  union
  select id from perfis where role in ('admin','analista','consultor','advogado');
$$;

create or replace function public.vendas_pagas(p_de timestamptz, p_ate timestamptz)
returns table(tipo text, descricao text, em timestamptz, valor numeric, user_id uuid, nome text, nova boolean)
language sql stable security invoker set search_path to 'public' as $$
  -- Uma linha por venda paga. O mesmo critério do livro de vendas (api/livro-vendas.js).
  with todas as (
    select case c.produto_tipo when 'curso' then 'Curso' when 'ebook' then 'eBook' else 'Produto' end as tipo,
           coalesce((select titulo from cursos_admin where id = c.produto_id), (select titulo from ebooks_admin where id = c.produto_id)) as descricao,
           c.pago_em as em, c.valor, c.user_id, null::text as nome, true as nova
      from compras_produtos c
     where c.valor > 0 and coalesce(c.gateway, '') <> 'manual' and c.pago_em is not null and c.status = 'ativo'
    union all
    select case when m.origem = 'recorrente' then 'Mensalidade' else 'Avulsa' end, m.dados_mp->>'description',
           coalesce((m.dados_mp->>'date_approved')::timestamptz, m.criado_em), m.valor, m.user_id, null,
           -- 1º pagamento da assinatura é venda nova; os seguintes são renovação
           not (m.origem = 'recorrente' and exists (select 1 from mp_pagamentos p
                 where p.external_ref = m.external_ref and p.status = 'approved' and p.criado_em < m.criado_em))
      from mp_pagamentos m
     where m.status = 'approved' and m.valor > 0 and coalesce(m.origem, '') <> 'terceiro'
       and not coalesce(m.dados_mp->'metadata' ? 'arrematacao_id', false)   -- honorário tem linha própria
       and not exists (select 1 from compras_produtos c where c.gateway_payment_id = m.mp_payment_id or c.id::text = m.dados_mp->'metadata'->>'compra_id')
       and not exists (select 1 from cobrancas_avulsas a where a.gateway_payment_id = m.mp_payment_id or a.id::text = m.dados_mp->'metadata'->>'cobranca_id')
    union all
    select 'Cobrança avulsa', a.descricao, a.pago_em, a.valor, null, a.destinatario_nome, true
      from cobrancas_avulsas a where a.status = 'paga' and a.pago_em is not null
  )
  select t.tipo, t.descricao, t.em, t.valor, t.user_id, coalesce(t.nome, p.nome, '(sem nome)'), t.nova
    from todas t left join perfis p on p.id = t.user_id
   where t.em >= p_de and t.em < p_ate
     and (t.user_id is null or t.user_id not in (select public.contas_fora_da_conta()));
$$;

create or replace function public.clientes_base()
returns table(id uuid, nome text, role text, criado_em timestamptz, homio boolean, ativada boolean, ativa_30d boolean,
              tem_objetivo boolean, tem_capital boolean, tem_local boolean, uf text, aceite boolean)
language sql stable security invoker set search_path to 'public' as $$
  select p.id, coalesce(p.nome, '(sem nome)'), p.role, p.created_at,
         exists (select 1 from homio_leads h where h.user_id = p.id and h.conta_nova),
         u.last_sign_in_at is not null,
         exists (select 1 from eventos_atividade e where e.user_id = p.id and e.criado_em > now() - interval '30 days'),
         coalesce(p.perfil_investidor, '') <> '',
         coalesce(p.faixa_capital, '') <> '' or p.capital_disponivel > 0,
         coalesce(p.endereco_uf, '') <> '' or coalesce(p.endereco_cidade, '') <> ''
           or (jsonb_typeof(p.cidades_interesse) = 'array' and jsonb_array_length(p.cidades_interesse) > 0),
         upper(coalesce(nullif(p.endereco_uf, ''), case when jsonb_typeof(p.cidades_interesse) = 'array' then p.cidades_interesse->0->>'uf' end)),
         p.lgpd_data is not null
    from perfis p left join auth.users u on u.id = p.id
   where coalesce(p.role, '') <> 'leiloeiro' and p.id not in (select public.contas_fora_da_conta());
$$;

-- ── Indicadores: uma linha por número, com a definição escrita ───────────────────────────────────────────────────
create or replace function public.indicadores_calcular(p_mes date default null)
returns table(bloco text, chave text, rotulo text, valor numeric, unidade text, medido boolean, motivo text, definicao text)
language plpgsql stable security invoker set search_path to 'public' as $$
declare
  v_ini timestamptz := date_trunc('month', coalesce(p_mes::timestamp, now() at time zone 'America/Sao_Paulo')) at time zone 'America/Sao_Paulo';
  v_fim timestamptz := least(now(), (date_trunc('month', coalesce(p_mes::timestamp, now() at time zone 'America/Sao_Paulo')) + interval '1 month') at time zone 'America/Sao_Paulo');
begin
  begin
    return query
    with v as materialized (select * from vendas_pagas(v_ini, v_fim))
    select 'dinheiro', x.c, x.r, x.v, x.u, true, null::text, x.d from (values
      ('vendas_valor', 'Vendas pagas no mês', (select coalesce(sum(v.valor), 0) from v), 'R$', 'Cursos, eBooks, mensalidades e cobranças avulsas pagos no mês. Sem equipe, conta de teste, honorários e despesas da conta do Mercado Pago. Assinatura paga pelo Asaas não entra (só existe no Asaas).'),
      ('vendas_novas_qtd', 'Vendas novas', (select count(*) from v where v.nova)::numeric, 'un', 'Quantidade de vendas pagas no mês, sem contar renovação de mensalidade.'),
      ('vendas_novas_valor', 'Vendas novas (R$)', (select coalesce(sum(v.valor), 0) from v where v.nova), 'R$', 'Valor das vendas novas do mês.'),
      ('recorrente_valor', 'Mensalidades recebidas', (select coalesce(sum(v.valor), 0) from v where v.tipo = 'Mensalidade'), 'R$', 'Mensalidades cobradas e pagas no mês. Não é projeção.')
    ) x(c, r, v, u, d);
  exception when others then
    return query select 'dinheiro', x.c, x.r, null::numeric, x.u, false, left(sqlerrm, 200), ''::text from (values
      ('vendas_valor', 'Vendas pagas no mês', 'R$'), ('vendas_novas_qtd', 'Vendas novas', 'un'), ('vendas_novas_valor', 'Vendas novas (R$)', 'R$'), ('recorrente_valor', 'Mensalidades recebidas', 'R$')) x(c, r, u);
  end;

  begin
    return query select 'dinheiro', 'honorarios_valor', 'Honorários recebidos', coalesce(sum(h.valor), 0), 'R$', true, null::text,
      'Honorários de arrematação confirmados no mês. Fora do total de vendas.'::text
      from honorarios_recebimentos h where h.status = 'confirmado' and h.criado_em >= v_ini and h.criado_em < v_fim;
  exception when others then
    return query select 'dinheiro', 'honorarios_valor', 'Honorários recebidos', null::numeric, 'R$', false, left(sqlerrm, 200), ''::text;
  end;

  begin
    return query select 'dinheiro', 'anuncios_gasto', 'Anúncios', coalesce(sum(m.gasto), 0), 'R$', true, null::text,
      'Gasto em anúncios informado pela Meta e pelo Google no mês. A leitura traz até o dia anterior.'::text
      from marketing_metricas_dia m
     where m.data >= (v_ini at time zone 'America/Sao_Paulo')::date and m.data < (v_ini at time zone 'America/Sao_Paulo')::date + interval '1 month';
  exception when others then
    return query select 'dinheiro', 'anuncios_gasto', 'Anúncios', null::numeric, 'R$', false, left(sqlerrm, 200), ''::text;
  end;

  begin
    return query
    with b as materialized (select * from clientes_base())
    select 'pessoas', x.c, x.r, x.v::numeric, 'un', true, null::text, x.d from (values
      ('contas', 'Contas de cliente', (select count(*) from b), 'Contas criadas, sem equipe, leiloeiro e conta de teste.'),
      ('contas_homio', 'Contas vindas da Homio', (select count(*) from b where b.homio), 'Contas abertas a partir de um lead da Homio (carteira do parceiro).'),
      ('ativadas', 'Contas ativadas', (select count(*) from b where b.ativada), 'Contas que já entraram no app ao menos uma vez.'),
      ('ativadas_homio', 'Contas ativadas (Homio)', (select count(*) from b where b.ativada and b.homio), 'Parte das ativadas que veio da Homio.'),
      ('ativas_30d', 'Ativas em 30 dias', (select count(*) from b where b.ativa_30d), 'Pessoas com alguma atividade registrada no app nos últimos 30 dias.'),
      ('ativas_30d_homio', 'Ativas em 30 dias (Homio)', (select count(*) from b where b.ativa_30d and b.homio), 'Parte das ativas que veio da Homio.'),
      ('perfis_mapeados', 'Perfis mapeados', (select count(*) from b where b.tem_objetivo and b.tem_capital and b.tem_local), 'A própria pessoa informou objetivo, capital e UF ou cidade. Nada deduzido por IA ou DDD.'),
      ('perfis_mapeados_homio', 'Perfis mapeados (Homio)', (select count(*) from b where b.tem_objetivo and b.tem_capital and b.tem_local and b.homio), 'Parte dos perfis mapeados que veio da Homio.'),
      ('com_aceite', 'Com aceite de privacidade', (select count(*) from b where b.aceite), 'Contas com data de aceite da LGPD gravada.'),
      ('pagantes', 'Contas em plano pago', (select count(*) from b where b.role ~ '^(top2|assessorado|clube)'), 'Contas hoje em Investidor Pro, Assessoria ou Clube.')
    ) x(c, r, v, d);
  exception when others then
    return query select 'pessoas', x.c, x.r, null::numeric, 'un', false, left(sqlerrm, 200), ''::text from (values
      ('contas', 'Contas de cliente'), ('contas_homio', 'Contas vindas da Homio'), ('ativadas', 'Contas ativadas'), ('ativadas_homio', 'Contas ativadas (Homio)'),
      ('ativas_30d', 'Ativas em 30 dias'), ('ativas_30d_homio', 'Ativas em 30 dias (Homio)'), ('perfis_mapeados', 'Perfis mapeados'),
      ('perfis_mapeados_homio', 'Perfis mapeados (Homio)'), ('com_aceite', 'Com aceite de privacidade'), ('pagantes', 'Contas em plano pago')) x(c, r);
  end;

  begin
    return query
    with n as (select dados, atualizado_em > now() - interval '36 hours' as fresco from plataforma_numeros_cache where id)
    select 'territorio', x.c, x.r, case when x.ok then x.v::numeric end, 'un', coalesce(x.ok and x.v is not null, false),
           case when x.ok and x.v is not null then null else 'leitura do acervo atrasada há mais de 36 horas ou ausente' end, x.d from (values
      ('ufs_com_pessoas', 'UFs com pessoas', (select count(distinct b.uf)::text from clientes_base() b where length(b.uf) = 2), true, 'Estados em que há ao menos um cliente com UF informada.'),
      ('lotes_ativos', 'Lotes ativos', (select dados->>'lotes' from n), (select fresco from n), 'Lotes de leilão em aberto no acervo.'),
      ('cidades_com_lote', 'Cidades com lote', (select dados->>'cidades' from n), (select fresco from n), 'Cidades com ao menos um lote ativo.'),
      ('leiloeiros', 'Leiloeiros e fontes', (select dados->>'leiloeiros' from n), (select fresco from n), 'Leiloeiros e fontes com lote ativo.'),
      ('cidades_com_preco', 'Cidades com preço por m²', (select count(distinct (ci.cidade_norm, ci.uf))::text from cidade_indicadores ci where ci.venda_m2 is not null), true, 'Cidades em que o Índice próprio tem preço de venda por m².')
    ) x(c, r, v, ok, d);
  exception when others then
    return query select 'territorio', x.c, x.r, null::numeric, 'un', false, left(sqlerrm, 200), ''::text from (values
      ('ufs_com_pessoas', 'UFs com pessoas'), ('lotes_ativos', 'Lotes ativos'), ('cidades_com_lote', 'Cidades com lote'), ('leiloeiros', 'Leiloeiros e fontes'), ('cidades_com_preco', 'Cidades com preço por m²')) x(c, r);
  end;
end $$;

-- Procura sem cobertura: cidades que pessoas distintas buscam e o Índice ainda não cobre. Mínimo de 3 pessoas.
create or replace function public.onde_agir()
returns table(cidade text, uf text, pessoas bigint, lotes bigint)
language sql stable security invoker set search_path to 'public' as $$
  with pedidos as (
    select b.user_id, upper(b.estado) uf, trim(c) cidade
      from busca_historico b, regexp_split_to_table(b.cidade, ',') c
     where b.criado_em > now() - interval '90 days' and coalesce(b.cidade, '') <> '' and b.user_id is not null
    union
    select p.id, upper(x->>'uf'), trim(x->>'cidade')
      from perfis p, jsonb_array_elements(case when jsonb_typeof(p.cidades_interesse) = 'array' then p.cidades_interesse else '[]'::jsonb end) x
  ), porcidade as (
    select max(d.cidade) cidade, d.uf, public.norm_cidade(d.cidade) n, count(distinct d.user_id) pessoas
      from pedidos d
     where length(d.uf) = 2 and coalesce(d.cidade, '') <> '' and d.user_id not in (select public.contas_fora_da_conta())
     group by d.uf, public.norm_cidade(d.cidade) having count(distinct d.user_id) >= 3
  )
  select c.cidade, c.uf, c.pessoas,
         (select count(*) from imoveis_leilao i where i.ativo and i.cidade_norm = c.n and i.estado = c.uf)
    from porcidade c
   where not exists (select 1 from cidade_indicadores ci where ci.cidade_norm = c.n and upper(ci.uf) = c.uf and ci.venda_m2 is not null)
   order by 3 desc, 4 desc limit 5;
$$;

-- ── Fila "Precisa de você": só o que se resolve com um ato do dono, com nome e motivo ────────────────────────────
create or replace function public.admin_precisa_de_voce()
returns jsonb language plpgsql stable security definer set search_path to 'public' set statement_timeout to '20s' as $$
declare
  v_fila jsonb := '[]'; v_parte jsonb; v_nao_lidos text[] := '{}';
  v_cb int; v_travados int; v_chamados int; v_zeradas int; v_conferir int;
begin
  if not public.is_admin() then
    raise exception 'acesso restrito a administradores' using errcode = '42501';
  end if;

  begin
    select count(*), coalesce(jsonb_agg(jsonb_build_object('tipo','chargeback','peso',0,'nome',coalesce(p.nome, c.user_email, '(sem nome)'),
             'motivo','Contestou a cobrança de R$ '||replace(to_char(c.valor,'FM999990.00'),'.',','),'desde',c.aberto_em,'user_id',c.user_id,'ref',c.id)), '[]')
      into v_cb, v_parte from chargebacks c left join perfis p on p.id = c.user_id where c.status = 'aberto';
    v_fila := v_fila || v_parte;
  exception when others then v_cb := null; v_nao_lidos := v_nao_lidos || 'chargebacks'::text; end;

  begin
    select count(*), coalesce(jsonb_agg(jsonb_build_object('tipo','travado','peso',case when t.pagante then 1 else 3 end,'nome',t.nome,
             'motivo',t.motivo,'desde',t.desde,'user_id',t.user_id,'pagante',t.pagante)), '[]')
      into v_travados, v_parte from (
        select c.user_id, max(c.nome) nome, bool_or(c.role ~ '^(top2|assessorado|clube)') pagante, min(c.primeiro) desde,
               string_agg(c.motivo || ' (' || c.tentativas || 'x): ' || replace(c.detalhe, 'recusado: ', ''), ' · ') motivo
          from cliente_travou(7) c
         where c.user_id is not null and c.gravidade = 'critico' and c.user_id not in (select public.contas_fora_da_conta())
         group by c.user_id) t;
    v_fila := v_fila || v_parte;
  exception when others then v_travados := null; v_nao_lidos := v_nao_lidos || 'clientes travados'::text; end;

  begin
    -- 23/12: a última fala precisa ser DO CLIENTE (ou o chamado pedir pessoa/decisão sua). Prazo: 24 h pagante, 72 h demais.
    select count(*), coalesce(jsonb_agg(jsonb_build_object('tipo','chamado','peso',case when x.pagante then 1 else 3 end,'nome',x.nome,
             'motivo',x.motivo,'desde',x.desde,'user_id',x.user_id,'ref',x.id,'pagante',x.pagante)), '[]')
      into v_chamados, v_parte from (
        select c.id, c.user_id, coalesce(p.nome, c.user_nome, '(sem nome)') nome, coalesce(p.role ~ '^(top2|assessorado|clube)', false) pagante,
               case when c.precisa_dono then coalesce(c.precisa_dono_motivo, 'Decisão sua no atendimento')
                    when u.autor_tipo = 'cliente' then 'Escreveu e ninguém respondeu: "' || left(regexp_replace(u.conteudo, '\s+', ' ', 'g'), 90) || '"'
                    else 'Pediu para falar com uma pessoa' end motivo,
               case when c.precisa_dono or u.autor_tipo <> 'cliente' then c.atualizado_em else u.criado_em end desde,
               coalesce(c.precisa_dono, false) decisao
          from chamados c left join perfis p on p.id = c.user_id
          left join lateral (select m.autor_tipo, m.conteudo, m.criado_em from chamados_mensagens m
                              where m.chamado_id = c.id and m.autor_tipo <> 'sistema' order by m.criado_em desc limit 1) u on true
         where c.status in ('aberto', 'em_atendimento', 'aguardando_atendente')
           and (c.precisa_dono or u.autor_tipo = 'cliente' or c.status = 'aguardando_atendente')
           and (c.user_id is null or c.user_id not in (select public.contas_fora_da_conta()))) x
     where x.decisao or x.desde < now() - case when x.pagante then interval '24 hours' else interval '72 hours' end;
    v_fila := v_fila || v_parte;
  exception when others then v_chamados := null; v_nao_lidos := v_nao_lidos || 'chamados'::text; end;

  begin
    select count(*), coalesce(jsonb_agg(jsonb_build_object('tipo','conferencia','peso',2,'nome',coalesce(p.nome, 'Pagamento '||coalesce(c.gateway,'')),
             'motivo','Pagou R$ '||replace(to_char(c.valor,'FM999990.00'),'.',',')||coalesce(', esperado R$ '||replace(to_char(c.esperado,'FM999990.00'),'.',','),'')||coalesce(' · '||c.motivo,''),
             'desde',c.criado_em,'ref',c.id)), '[]')
      into v_conferir, v_parte from pagamentos_conferencia c left join perfis p on p.id::text = split_part(c.referencia, '|', 1) where c.conferido_em is null;
    v_fila := v_fila || v_parte;
  exception when others then v_conferir := null; v_nao_lidos := v_nao_lidos || 'pagamentos a conferir'::text; end;

  begin
    select coalesce(jsonb_agg(jsonb_build_object('tipo','assessoria','peso',2,'nome',o.nome,'motivo',o.motivo,'desde',o.desde,'user_id',o.cliente_id,'ref',o.oportunidade_id)), '[]')
      into v_parte from (
        select q.oportunidade_id, q.cliente_id, coalesce(max(p.nome), '(sem nome)') nome, min(q.desde) desde,
               'Assessoria parada: ' || string_agg(case q.tipo when 'aprovada_sem_reuniao' then 'aprovou e está sem reunião'
                    when 'aviso_nao_saiu' then 'o aviso não chegou' else 'sem resposta há mais de 3 dias' end, ' e ') motivo
          from oportunidades_paradas() q left join perfis p on p.id = q.cliente_id
         where q.cliente_id not in (select public.contas_fora_da_conta()) group by 1, 2) o;
    v_fila := v_fila || v_parte;
  exception when others then v_nao_lidos := v_nao_lidos || 'assessoria'::text; end;

  begin
    select coalesce(jsonb_agg(jsonb_build_object('tipo','atraso','peso',2,'nome',coalesce(p.nome,'(sem nome)'),'motivo','Mensalidade em atraso',
             'desde',p.inadimplente_desde::timestamptz,'user_id',p.id)), '[]')
      into v_parte from perfis p where p.inadimplente_desde is not null and p.id not in (select public.contas_fora_da_conta());
    v_fila := v_fila || v_parte;
  exception when others then v_nao_lidos := v_nao_lidos || 'mensalidades em atraso'::text; end;

  select (valor #>> '{}')::int into v_zeradas from cache_resumo
   where chave = 'fontes_zeradas' and calculado_em > now() - interval '36 hours';

  select coalesce(jsonb_agg(i order by (i->>'peso')::int, i->>'desde'), '[]') into v_fila from jsonb_array_elements(v_fila) i;
  return jsonb_build_object(
    'Financeiro',  jsonb_build_object('chargebacks', v_cb, 'conferir', v_conferir),
    'Início',      jsonb_build_object('fila', jsonb_array_length(v_fila), 'clientes_travados', v_travados, 'chamados_sem_resposta', v_chamados),
    'Operacional', jsonb_build_object('fontes_zeradas', v_zeradas),
    'fila', v_fila, 'nao_lidos', to_jsonb(v_nao_lidos), 'lido_em', now());
end $$;

-- ── Fotografia mensal: só totais, sem dado pessoal ───────────────────────────────────────────────────────────────
create table if not exists public.indicadores_mensais (
  competencia date not null, chave text not null, bloco text not null, rotulo text not null,
  valor numeric, unidade text not null, medido boolean not null, motivo text, definicao text not null,
  versao int not null, medido_em timestamptz not null default now(),
  primary key (competencia, chave));
create table if not exists public.indicadores_fechamentos (
  competencia date primary key, codigo text not null, medido_em timestamptz not null, fechado_em timestamptz not null default now(), email_em timestamptz);
alter table public.indicadores_mensais enable row level security;
alter table public.indicadores_fechamentos enable row level security;
comment on table public.indicadores_mensais is 'Fotografia mensal dos indicadores (só totais). Regravada todo dia até o mês fechar; mês fechado não muda. Sem política: só servidor e a RPC de admin.';

create or replace function public.indicadores_fotografar()
returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare
  v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_mes date := date_trunc('month', v_hoje)::date;
  v_n int := 0; v_fechou date[] := '{}'; r record;
begin
  if coalesce(auth.role(), 'servidor') in ('anon', 'authenticated') then raise exception 'só o servidor' using errcode = '42501'; end if;
  if not exists (select 1 from indicadores_fechamentos where competencia = v_mes) then
    insert into indicadores_mensais as t (competencia, chave, bloco, rotulo, valor, unidade, medido, motivo, definicao, versao, medido_em)
    select v_mes, i.chave, i.bloco, i.rotulo, i.valor, i.unidade, i.medido, i.motivo, i.definicao, 1, now() from indicadores_calcular() i
    on conflict (competencia, chave) do update set valor = excluded.valor, medido = excluded.medido, motivo = excluded.motivo,
      rotulo = excluded.rotulo, definicao = excluded.definicao, versao = excluded.versao, medido_em = excluded.medido_em
      -- falha de hoje não apaga a medição boa de ontem (a data da medição mostra a idade)
      where excluded.medido or not t.medido;
    get diagnostics v_n = row_count;
  end if;
  -- Fecha no último dia do mês (o cron roda às 23h50 de Brasília) ou, se aquela rodada falhou, na primeira depois.
  for r in select m.competencia, max(m.medido_em) em,
                  encode(sha256(convert_to(string_agg(m.chave||'='||coalesce(m.valor::text,'nao medido')||';v'||m.versao, '|' order by m.chave), 'UTF8')), 'hex') codigo
             from indicadores_mensais m
            where not exists (select 1 from indicadores_fechamentos f where f.competencia = m.competencia)
              and (m.competencia < v_mes or (v_hoje + 1) >= (v_mes + interval '1 month')::date)
            group by m.competencia loop
    insert into indicadores_fechamentos (competencia, codigo, medido_em) values (r.competencia, r.codigo, r.em);
    v_fechou := v_fechou || r.competencia;
  end loop;
  return jsonb_build_object('competencia', v_mes, 'gravados', v_n, 'fechados', to_jsonb(v_fechou),
    'nao_medidos', (select count(*) from indicadores_mensais where competencia = v_mes and not medido));
end $$;

-- ── O que a tela lê ──────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.admin_inicio()
returns jsonb language plpgsql stable security definer set search_path to 'public' set statement_timeout to '20s' as $$
declare
  v_agora timestamp := now() at time zone 'America/Sao_Paulo';
  v_ant numeric; v_onde jsonb; v_onde_erro text; v_sis jsonb; v_ant_ok boolean := true;
begin
  if not public.is_admin() then raise exception 'acesso restrito a administradores' using errcode = '42501'; end if;
  begin
    -- mesmo dia e hora do mês anterior ("- 1 mês" já corta 31 para o último dia)
    select coalesce(sum(valor), 0) into v_ant from vendas_pagas(
      (date_trunc('month', v_agora) - interval '1 month') at time zone 'America/Sao_Paulo', (v_agora - interval '1 month') at time zone 'America/Sao_Paulo');
  exception when others then v_ant_ok := false; end;
  begin select coalesce(jsonb_agg(o), '[]') into v_onde from onde_agir() o;
  exception when others then v_onde := null; v_onde_erro := left(sqlerrm, 200); end;
  begin
    -- Assunto de negócio (cliente, assessoria, atendimento, lançamento) tem lugar na fila/Comercial, não na linha técnica.
    with l as (select executado_em, itens from health_check_logs order by executado_em desc limit 60),
    it as (select l.executado_em, i->>'nome' nome, i->>'status' st from l, jsonb_array_elements(l.itens) i
            where i->>'nome' !~ '^(Cliente|Assessoria|Atendimento|Lançamento|Comercial|Supabase — chamados)'),
    u as (select max(executado_em) em from l)
    select jsonb_build_object('verificado_em', (select em from u),
      'avisos', (select count(*) from it, u where it.executado_em = u.em and it.st = 'aviso'),
      'falhas', (select coalesce(jsonb_agg(jsonb_build_object('nome', it.nome, 'desde',
                   (select min(b.executado_em) from it b where b.nome = it.nome and b.st = 'erro'
                      and b.executado_em > coalesce((select max(c.executado_em) from it c where c.nome = it.nome and c.st <> 'erro'), '-infinity')))), '[]')
                   from it, u where it.executado_em = u.em and it.st = 'erro')) into v_sis;
  exception when others then v_sis := null; end;
  return jsonb_build_object(
    'numeros', (select jsonb_object_agg(i.chave, to_jsonb(i) - 'chave') from indicadores_calcular() i),
    'vendas_mes_anterior', case when v_ant_ok then v_ant end,
    'anuncios_ate', (select max(data) from marketing_metricas_dia),
    'onde_agir', v_onde, 'onde_agir_erro', v_onde_erro, 'sistema', v_sis,
    'fotos', (select coalesce(jsonb_agg(f order by f.competencia desc), '[]') from (
        select m.competencia, max(m.medido_em) medido_em, count(*) filter (where not m.medido) nao_medidos, max(c.codigo) codigo
          from indicadores_mensais m left join indicadores_fechamentos c using (competencia) group by m.competencia order by 1 desc limit 24) f),
    'lido_em', now());
end $$;

-- A lista que compõe cada número (rastreabilidade): todo número da tela abre quem/o que está dentro dele.
create or replace function public.admin_inicio_lista(p_qual text)
returns jsonb language plpgsql stable security definer set search_path to 'public' set statement_timeout to '20s' as $$
declare v_ini timestamptz := date_trunc('month', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'; v jsonb; n bigint;
begin
  if not public.is_admin() then raise exception 'acesso restrito a administradores' using errcode = '42501'; end if;
  if p_qual in ('vendas_valor', 'vendas_novas_qtd', 'recorrente_valor') then
    select count(*), coalesce(jsonb_agg(jsonb_build_object('user_id', x.user_id, 'titulo', x.nome, 'sub', x.tipo||coalesce(' · '||x.descricao, ''), 'valor', x.valor, 'em', x.em) order by x.em desc), '[]')
      into n, v from vendas_pagas(v_ini, now()) x
     where p_qual = 'vendas_valor' or (p_qual = 'vendas_novas_qtd' and x.nova) or (p_qual = 'recorrente_valor' and x.tipo = 'Mensalidade');
  elsif p_qual in ('ativadas', 'ativas_30d', 'perfis_mapeados') then
    with b as (select * from clientes_base() c
                where (p_qual = 'ativadas' and c.ativada) or (p_qual = 'ativas_30d' and c.ativa_30d)
                   or (p_qual = 'perfis_mapeados' and c.tem_objetivo and c.tem_capital and c.tem_local))
    select (select count(*) from b), coalesce(jsonb_agg(jsonb_build_object('user_id', t.id, 'titulo', t.nome,
             'sub', concat_ws(' · ', case when t.homio then 'Homio' end, t.uf), 'em', t.criado_em) order by t.criado_em desc), '[]')
      into n, v from (select * from b order by criado_em desc limit 500) t;
  elsif p_qual ~ '^foto:\d{4}-\d{2}-\d{2}$' then
    select count(*), coalesce(jsonb_agg(to_jsonb(m) order by m.bloco, m.chave), '[]') into n, v from indicadores_mensais m where m.competencia = substr(p_qual, 6)::date;
  else raise exception 'lista desconhecida'; end if;
  return jsonb_build_object('total', n, 'linhas', v);
end $$;
