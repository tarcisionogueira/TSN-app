-- CUSTO DO SISTEMA E CUSTO DA CAMPANHA na tela Início (dono, 25/12): dois quadros, sem painel nem DRE próprios.
-- De onde vem cada linha:
--  · IA = consumo medido (uso_integracoes), nunca a recarga do cartão. geracao_custos é PARTE dele: subtrai, não soma;
--  · mensalidade = cobrança real do mês (extrato ou mp_pagamentos, o mesmo id nos dois: conta uma vez); sem ela, o cadastro;
--  · anúncios = consumo diário (marketing_metricas_dia), nunca a recarga;
--  · tarifa do WhatsApp (Metapay) = dividida pela parte das mensagens tarifadas que saiu de disparo em lote.
-- A conta contábil de cada item fica no plano de contas que já existe (conta_dre), sem grupo novo.

create table if not exists public.custo_recorrente (
  id bigint generated always as identity primary key,
  nome text not null,
  cenario text not null check (cenario in ('sistema', 'campanha')),
  valor numeric(12,2) not null check (valor > 0),
  rateio_pct numeric(5,2) not null default 100 check (rateio_pct > 0 and rateio_pct <= 100),
  padrao_cobranca text not null,
  conta_dre text not null references public.plano_contas(codigo),
  inicio date not null, fim date, ativo boolean not null default true,
  criado_em timestamptz not null default now(),
  unique (nome, inicio));
create index if not exists idx_custo_recorrente_conta on public.custo_recorrente(conta_dre);
alter table public.custo_recorrente enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'custo_recorrente' and policyname = 'custo_recorrente_admin') then
    create policy custo_recorrente_admin on public.custo_recorrente for all to authenticated
      using ((select public.is_admin())) with check ((select public.is_admin()));
  end if;
end $$;
comment on table public.custo_recorrente is 'Mensalidades do BidPro. Valem quando o mês ainda não tem cobrança real que case com padrao_cobranca. Só admin.';

-- Carga inicial (8 mensalidades, vigência 2026-12) feita direto no banco: este repositório é público e valor pago não entra aqui.
-- Mudou o preço: encerre a linha (fim) e insira outra com o novo inicio. padrao_cobranca = começo da descrição no cartão, ex.: '^vercel'.
-- Dólar só deste cálculo. Não é o credito_config (que define o preço dos créditos).
insert into public.app_config (key, value) values ('custo_dolar_brl', '5.97') on conflict (key) do nothing;

create or replace function public.custo_operacao_itens(p_mes date default null)
returns table(cenario text, item text, valor numeric, origem text, detalhe text)
language plpgsql stable security invoker set search_path to 'public' as $$
declare
  v_ini date := date_trunc('month', coalesce(p_mes::timestamp, now() at time zone 'America/Sao_Paulo'))::date;
  v_fim date := (v_ini + interval '1 month')::date;
  v_dolar numeric := (select c.value::numeric from app_config c where c.key = 'custo_dolar_brl');
begin
  if v_dolar is null then raise exception 'cotação do dólar (custo_dolar_brl) não cadastrada'; end if;
  return query
  with cob as materialized (
    -- o extrato e o mp_pagamentos guardam o mesmo pagamento com o mesmo id: fica um só, com preferência ao extrato
    select distinct on (c.id) c.id, c.dia, c.descricao, c.valor from (
      select case when l.banco = 'Mercado Pago' then l.chave_origem else l.banco || ':' || l.chave_origem end id, l.data dia, l.descricao, l.valor_bruto valor, 1 pri
        from conciliacao_lancamento l where l.direcao = 'saida'
      union all
      select m.mp_payment_id, (m.criado_em at time zone 'America/Sao_Paulo')::date, m.dados_mp->>'description', m.valor, 2
        from mp_pagamentos m where m.origem = 'terceiro' and m.status = 'approved') c
     order by c.id, c.pri
  ), mes as (select * from cob where cob.dia >= v_ini and cob.dia < v_fim),
  vig as (
    -- uma linha por serviço: a vigência do mês (ou a mais próxima, que só serve para achar cobrança real)
    select distinct on (r.nome) r.*, r.inicio < v_fim and (r.fim is null or r.fim >= v_ini) vigente
      from custo_recorrente r where r.ativo order by r.nome, (r.inicio < v_fim) desc, r.inicio desc
  ), mens as (
    select v.cenario, v.nome, v.valor cad, v.rateio_pct, v.vigente, q.pago, q.dia
      from vig v left join lateral (select sum(m.valor) pago, max(m.dia) dia from mes m where m.descricao ~* v.padrao_cobranca) q on true
  ), ia as (
    select v_dolar * coalesce((select sum(u.custo_usd_micro) from uso_integracoes u
             where u.provedor in ('claude', 'gemini') and u.dia >= v_ini and u.dia < v_fim), 0) / 1000000 total,
           v_dolar * coalesce((select sum(g.custo_micro) from geracao_custos g
             where g.criado_em >= v_ini::timestamp at time zone 'UTC' and g.criado_em < v_fim::timestamp at time zone 'UTC'), 0) / 1000000 geracao
  ), wa as (
    select coalesce((select sum(m.valor) from mes m where m.descricao ~* '^metapay'), 0) pago,
           coalesce((select avg(case when exists (select 1 from wa_lote_itens i where i.wamid = w.wamid) then 1 else 0 end)
              from wa_mensagens w where w.direcao = 'enviada' and w.preco_categoria in ('marketing', 'utility', 'authentication')
               and w.ocorrido_em >= v_ini::timestamp at time zone 'America/Sao_Paulo' and w.ocorrido_em < v_fim::timestamp at time zone 'America/Sao_Paulo'), 0) lote
  ), tudo as (
    select m.cenario, m.nome, coalesce(m.pago, m.cad) * m.rateio_pct / 100, case when m.pago is null then 'cadastrado' else 'cobrado' end,
           case when m.pago is null then 'valor cadastrado, sem cobrança no mês até agora' else 'cobrado em ' || to_char(m.dia, 'DD/MM') end
           || case when m.rateio_pct < 100 then ' · ' || m.rateio_pct::float || '% da fatura' else '' end
      from mens m where m.pago is not null or m.vigente
    union all select 'sistema', 'IA: relatórios e leitura de documentos', least(ia.geracao, ia.total), 'medido', 'consumo medido' from ia
    union all select 'sistema', 'IA: WhatsApp, e-mails e automações', ia.total - least(ia.geracao, ia.total), 'medido', 'consumo medido' from ia
    union all select 'sistema', 'WhatsApp: atendimento', wa.pago * (1 - wa.lote), 'cobrado', 'tarifa cobrada pela Meta' from wa
    union all select 'campanha', 'WhatsApp: disparos', wa.pago * wa.lote, 'cobrado', 'tarifa cobrada pela Meta' from wa
    union all select 'campanha', 'Anúncios: ' || k.canal, sum(k.gasto), 'medido', 'consumo até ' || to_char(max(k.data), 'DD/MM')
      from marketing_metricas_dia k where k.data >= v_ini and k.data < v_fim group by k.canal
  )
  select t.* from tudo t(cenario, item, valor, origem, detalhe) where round(t.valor, 2) > 0;
end $$;

-- Mesmos corpos de 20261223b, com o bloco e o ramo novos.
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

  -- 25/12: custo do sistema e da campanha, somados da MESMA lista que o quadro abre.
  begin
    return query
    with i as materialized (select * from custo_operacao_itens(p_mes))
    select 'dinheiro', x.c, x.r, (select coalesce(sum(i.valor), 0) from i where i.cenario = x.k), 'R$', true, null::text, x.d from (values
      ('custo_sistema', 'Custo do sistema', 'sistema', 'O que o BidPro paga para funcionar no mês, mesmo sem vender: assinaturas e IA consumida até hoje. Mensalidade sem cobrança no mês entra pelo valor cadastrado.'),
      ('custo_campanha', 'Custo da campanha', 'campanha', 'Anúncios consumidos (nunca a recarga), disparos de WhatsApp em lote e ferramentas de divulgação e webinar no mês.')
    ) x(c, r, k, d);
  exception when others then
    return query select 'dinheiro', x.c, x.r, null::numeric, 'R$', false, left(sqlerrm, 200), ''::text from (values
      ('custo_sistema', 'Custo do sistema'), ('custo_campanha', 'Custo da campanha')) x(c, r);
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
  elsif p_qual in ('custo_sistema', 'custo_campanha') then
    select count(*), coalesce(jsonb_agg(jsonb_build_object('titulo', x.item, 'valor', round(x.valor, 2),
             'sub', replace(to_char(100 * x.valor / nullif(x.total, 0), 'FM990.0'), '.', ',') || '% · ' || x.detalhe) order by x.valor desc), '[]')
      into n, v from (select i.*, sum(i.valor) over () total from custo_operacao_itens() i where 'custo_' || i.cenario = p_qual) x;
  elsif p_qual ~ '^foto:\d{4}-\d{2}-\d{2}$' then
    select count(*), coalesce(jsonb_agg(to_jsonb(m) order by m.bloco, m.chave), '[]') into n, v from indicadores_mensais m where m.competencia = substr(p_qual, 6)::date;
  else raise exception 'lista desconhecida'; end if;
  return jsonb_build_object('total', n, 'linhas', v);
end $$;
