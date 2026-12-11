-- Cliente 360: TODA interação do cliente numa linha do tempo só, e as conversas de WhatsApp por dia e por pessoa
-- (dono, 12/12: "registro de conversas por dia e por pessoa… extrair para auditoria e até encaminhar"; "o cliente 360
-- registrar toda interação do sistema, inclusive as partes novas: lotes em leilão, WhatsApp, registro, tudo").
-- SECURITY INVOKER de propósito: quem chama vê só o que a RLS dele deixa. A tela chega pelo servidor (service_role,
-- api/admin-usuario-360.js, só admin/analista); um usuário comum que chamasse direto veria só o que já é dele.

create or replace function public.cliente_linha_do_tempo(uid uuid, p_de timestamptz default null, p_ate timestamptz default null, p_limite int default 3000)
returns table(em timestamptz, canal text, tipo text, resumo text, ref text)
language sql stable
set search_path to 'public', 'pg_temp'
set statement_timeout to '8s'
as $$
  with tels as (
    select telefone from wa_conversas where user_id = uid
    union
    select t from (select regexp_replace(coalesce(telefone, ''), '\D', '', 'g') d from perfis where id = uid) p,
      lateral (values (p.d), ('55' || p.d)) v(t) where length(p.d) >= 10
  ),
  ev as (
    select a.criado_em em, 'sistema' canal, a.evento tipo, coalesce(a.detalhe, '') resumo, a.meta->>'imovel_id' ref from atividade_log a where a.user_id = uid
    union all
    select m.criado_em, 'whatsapp', case when m.direcao = 'recebida' then 'cliente' else coalesce(m.autor, 'enviada') end,
           coalesce(nullif(m.texto, ''), '[' || coalesce(m.tipo, 'mídia') || ']'), m.wamid
      from wa_mensagens m where m.telefone in (select telefone from tels)
    union all
    select cm.criado_em, 'chat', coalesce(cm.autor_tipo, 'mensagem'), coalesce(c.titulo, '') || ': ' || left(coalesce(cm.conteudo, ''), 1000), c.id::text
      from chamados c join chamados_mensagens cm on cm.chamado_id = c.id
     where c.user_id = uid and coalesce(cm.canal, '') <> 'whatsapp'
    union all
    select e.enviado_em, 'email', coalesce(e.tipo, 'email'), coalesce(e.assunto, '') || ' · ' || coalesce(e.status, ''), e.resend_id
      from emails_log e where e.user_id = uid or lower(e.destinatario) = lower((select email from auth.users where id = uid))
    union all
    select ae.enviado_em, 'lote_enviado', 'alerta', coalesce(i.titulo, 'lote') || coalesce(' · ' || i.cidade || '/' || i.estado, ''), ae.imovel_id::text
      from alertas_enviados ae left join imoveis_leilao i on i.id = ae.imovel_id where ae.user_id = uid
    union all
    select v.visto_em, 'lote_visto', 'visto', coalesce(v.titulo, 'lote') || coalesce(' · ' || v.cidade || '/' || v.estado, '') || ' (' || v.vezes || 'x)', v.imovel_id::text
      from imovel_visto v where v.user_id = uid
    union all
    select x.em, 'oportunidade', x.tipo, coalesce(o.retrato->'lote'->>'titulo', o.imovel_id::text) || coalesce(' · ' || x.nota, ''), o.imovel_id::text
      from oportunidades_selecionadas o, lateral (values
        (o.selecionada_em, 'selecionada', o.motivo_equipe),
        (o.decidida_em, o.status, coalesce(o.motivo_recusa, o.decisao_canal)),
        (o.teto_proposto_em, 'teto_proposto', o.teto_proposto::text),
        (o.etapa_em, o.etapa_aquisicao, o.etapa_nota),
        (o.retirada_em, 'retirada', o.retirada_motivo)) x(em, tipo, nota)
     where o.cliente_id = uid and x.em is not null
    union all
    select x.em, 'lance', x.tipo, 'até R$ ' || al.valor_maximo || ' · ' || al.canal, al.imovel_id::text
      from autorizacoes_lance al, lateral (values (al.criada_em, 'autorizado'), (al.revogada_em, 'revogado')) x(em, tipo)
     where al.cliente_id = uid and x.em is not null
    union all
    select rp.criado_em, 'relatorio', 'pedido_' || rp.tipo, coalesce(rp.pedido_por, '') || ' · ' || rp.status, rp.imovel_id::text
      from relatorio_pedidos rp where rp.para_user_id = uid
    union all
    select x.em, 'relatorio', x.tipo, coalesce(x.titulo, '') || coalesce(' · ' || x.cidade, '') || ' · ' || x.status, x.imovel_id::text from (
      select created_at em, 'mercado' tipo, titulo, cidade, status, imovel_id from analises_mercado where user_id = uid
      union all select created_at, 'documental', titulo, cidade, status, imovel_id from analises_documental where user_id = uid
      union all select created_at, 'laudo', titulo, cidade, status, imovel_id from analises_laudo where user_id = uid) x
    union all
    select cs.criado_em, 'cartorio', cs.tipo, cs.status || coalesce(' · honorário R$ ' || cs.honorario, ''), cs.imovel_id::text
      from cartorio_servicos cs where cs.cliente_id = uid
    union all
    select op.criado_em, 'registro', 'onr_' || coalesce(op.status, ''), coalesce(op.cartorio_nome, '') || coalesce(' · protocolo ' || op.numero_protocolo, ''), op.imovel_id::text
      from onr_protocolos op where op.user_id = uid
    union all
    select x.em, 'caso', x.tipo, coalesce(cs.imovel_endereco, ''), cs.imovel_id::text
      from casos cs, lateral (values (cs.created_at, 'aberto'), (cs.arrematado_em, 'arrematado'), (cs.juridico_enviado_em, 'juridico_enviado'),
        (cs.registro_em, 'registrado'), (cs.posse_em, 'posse'), (cs.concluido_em, 'concluido')) x(em, tipo)
     where cs.cliente_id = uid and x.em is not null
  )
  select em, canal, tipo, left(resumo, 2000), ref from ev
   where em is not null and (p_de is null or em >= p_de) and (p_ate is null or em < p_ate)
   order by em desc limit least(greatest(coalesce(p_limite, 3000), 1), 10000);
$$;

-- Conversas de WhatsApp de UM dia (horário de Brasília), uma linha por pessoa — clientes e leads.
create or replace function public.wa_conversas_do_dia(p_dia date)
returns table(telefone text, nome text, user_id uuid, recebidas int, enviadas int, primeira timestamptz, ultima timestamptz)
language sql stable
set search_path to 'public', 'pg_temp'
as $$
  select m.telefone, max(c.nome), max(c.user_id::text)::uuid,
         count(*) filter (where m.direcao = 'recebida')::int, count(*) filter (where m.direcao <> 'recebida')::int,
         min(m.criado_em), max(m.criado_em)
    from wa_mensagens m left join wa_conversas c on c.telefone = m.telefone
   where m.criado_em >= (p_dia::timestamp at time zone 'America/Sao_Paulo')
     and m.criado_em < ((p_dia + 1)::timestamp at time zone 'America/Sao_Paulo')
   group by m.telefone order by max(m.criado_em) desc;
$$;
