-- VENDAS E CHECKOUTS, ajuste (15/12): honorário quitado por outro caminho não pode aparecer como vencido. Só muda `arr.quitado`.
-- Só o servidor chama (api/vendas-checkouts.js confere o admin e cruza com o Asaas ao vivo). p_refs traz os ids
-- que apareceram no Asaas e podem ser de antes da janela: a linha precisa do nome mesmo assim.
create or replace function public.vendas_checkouts_base(p_desde timestamptz, p_refs uuid[] default '{}')
returns jsonb
language sql
stable
security definer
set search_path to 'public', 'pg_catalog'
as $function$
  with cp as (
    select c.* from compras_produtos c
     where (coalesce(c.valor, 0) > 0 and coalesce(c.gateway, '') <> 'manual')
       and (c.criado_em >= p_desde or c.pago_em >= p_desde or c.id = any(p_refs))
  ), av as (
    select a.* from cobrancas_avulsas a
     where a.criado_em >= p_desde or a.pago_em >= p_desde or a.id = any(p_refs)
  ), mp as (
    select m.* from mp_pagamentos m
     where m.criado_em >= p_desde and coalesce(m.valor, 0) > 0
       and coalesce(m.origem, '') <> 'terceiro'   -- conta pessoal/outros recebimentos: não é checkout nosso
  ), rec as (
    select l.id, l.criado_em, l.user_id, l.detalhes from audit_logs l
     where l.acao = 'cartao_recusado' and l.criado_em >= p_desde
  ), ini as (
    select l.criado_em, l.detalhes from audit_logs l
     where l.acao = 'compra_produto_iniciada' and l.detalhes->>'compra_id' in (select id::text from cp)
  ), arr as (
    select a.id, coalesce(a.cliente_id, a.arrematante_id) as user_id, i.titulo, a.honorarios_status = 'pago' as quitado
      from arrematacoes a left join imoveis_leilao i on i.id = a.imovel_id
     where a.id = any(p_refs) or a.id::text in (select dados_mp->'metadata'->>'arrematacao_id' from mp)
        or a.id::text in (select split_part(detalhes->>'ref', '|', 2) from rec where detalhes->>'ref' like 'honorario|%')
  ), gente as (
    select user_id as id from cp union select user_id from mp union select user_id from rec
    union select user_id from arr union select unnest(p_refs)
  )
  select jsonb_build_object(
    'compras', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', c.id, 'user_id', c.user_id, 'tipo', c.produto_tipo, 'valor', c.valor, 'status', c.status,
        'criado_em', c.criado_em, 'pago_em', c.pago_em, 'gateway', c.gateway, 'gateway_payment_id', c.gateway_payment_id,
        'campanha', c.oferta_campanha, 'ref_codigo', c.ref_codigo, 'plano_ate', c.plano_concedido_ate,
        'atribuicao', c.atribuicao,
        'produto', case c.produto_tipo
            when 'curso' then (select titulo from cursos_admin where id = c.produto_id)
            when 'ebook' then (select titulo from ebooks_admin where id = c.produto_id) end)), '[]') from cp c),
    'avulsas', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', a.id, 'descricao', a.descricao, 'valor', a.valor, 'status', a.status, 'criado_em', a.criado_em,
        'pago_em', a.pago_em, 'meio', a.meio, 'nome', a.destinatario_nome, 'email', a.destinatario_email,
        'gateway_payment_id', a.gateway_payment_id,
        'cartorio', exists (select 1 from servicos_cartorio_parcelas s where s.cobranca_avulsa_id = a.id))), '[]') from av a),
    'inter', (select coalesce(jsonb_agg(jsonb_build_object(
        'cobranca_id', x.cobranca_avulsa_id, 'situacao', x.situacao, 'valor', x.valor, 'vencimento', x.vencimento,
        'pago_em', x.pago_em, 'criado_em', x.criado_em)), '[]')
        from inter_cobrancas x where x.cobranca_avulsa_id in (select id from av)),
    'mp', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', m.mp_payment_id, 'user_id', m.user_id, 'plano', m.plano_key, 'valor', m.valor, 'status', m.status,
        'motivo', case when m.status = 'rejected' then mp_motivo_recusa(m.status_detalhe) end,
        'detalhe', m.status_detalhe, 'metodo', m.metodo, 'tipo_meio', m.dados_mp->>'payment_type_id',
        'parcelas', m.dados_mp->>'installments', 'descricao', m.dados_mp->>'description',
        'ref', m.external_ref, 'meta', jsonb_build_object('tipo', m.dados_mp->'metadata'->>'tipo',
            'cobranca_id', m.dados_mp->'metadata'->>'cobranca_id', 'arrematacao_id', m.dados_mp->'metadata'->>'arrematacao_id',
            'compra_id', m.dados_mp->'metadata'->>'compra_id', 'proposito', m.dados_mp->'metadata'->>'proposito'),
        'vence_em', m.dados_mp->>'date_of_expiration', 'criado_em', m.criado_em,
        -- 1º pagamento aprovado da assinatura = venda; os seguintes = renovação automática
        'renovacao', m.origem = 'recorrente' and exists (select 1 from mp_pagamentos p
            where p.external_ref = m.external_ref and p.status = 'approved' and p.criado_em < m.criado_em))), '[]') from mp m),
    'recusas', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'em', r.criado_em, 'user_id', r.user_id, 'compra_id', r.detalhes->>'compra_id',
        'ref', r.detalhes->>'ref', 'motivo', r.detalhes->>'motivo')), '[]') from rec r),
    'iniciadas', (select coalesce(jsonb_agg(jsonb_build_object(
        'compra_id', i.detalhes->>'compra_id', 'meio', i.detalhes->>'meio', 'parcelas', i.detalhes->>'parcelas',
        'em', i.criado_em)), '[]') from ini i),
    'arrematacoes', (select coalesce(jsonb_agg(to_jsonb(a)), '[]') from arr a),
    'pessoas', (select coalesce(jsonb_object_agg(p.id, jsonb_build_object('nome', p.nome, 'tel', p.telefone, 'email', u.email,
        'equipe', p.role in ('admin','analista','juridico','suporte','consultor','advogado'))), '{}')
        from perfis p left join auth.users u on u.id = p.id where p.id in (select id from gente where id is not null)),
    'planos', (select coalesce(jsonb_object_agg(plano_key, nome), '{}') from planos_config),
    'contas_teste', (select coalesce(jsonb_agg(e->>'id'), '[]') from app_config, jsonb_array_elements(value::jsonb) e where key = 'contas_teste'),
    'contadores', jsonb_build_object(
        'conferir', (select count(*) from pagamentos_conferencia where conferido_em is null),
        'saques', (select count(*) from saques where status = 'pendente'),
        'chargebacks', (select count(*) from chargebacks where status = 'aberto'),
        'classificar', (select count(*) from conciliacao_lancamento where conta = '9.9' or conta is null))
  );
$function$;
revoke all on function public.vendas_checkouts_base(timestamptz, uuid[]) from public, anon, authenticated;
grant execute on function public.vendas_checkouts_base(timestamptz, uuid[]) to service_role;
