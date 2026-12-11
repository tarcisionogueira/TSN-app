-- 11/12 (dono): "o aprendizado dos perfis dos clientes/investidores" tem que ficar registrado.
--
-- Até aqui o perfil que a IA do WhatsApp levanta (busca, objetivo, experiência, região, capital,
-- prazo, interesse, temperatura) vivia em UM campo, `wa_conversas.perfil_lead`, SOBRESCRITO a cada
-- atualização (api/whatsapp-responder.js). A versão anterior sumia: não dava para ver como o
-- investidor evoluiu (capital que subiu, região que mudou, de "frio" a "quente").
--
-- Agora cada versão DIFERENTE vira uma linha em `wa_perfil_historico`, por gatilho no banco — o
-- respondedor não precisa mudar e nenhum caminho de gravação escapa. A tabela entra na mesma trava
-- de registro permanente de 20261212h (não apaga).
--
-- Consumo: Atendimento (rpc `wa_perfil_historico_do_chamado`) e Cliente 360 (canal 'perfil' em
-- `cliente_linha_do_tempo`).

create table if not exists public.wa_perfil_historico (
  id            bigserial primary key,
  telefone      text not null,
  user_id       uuid,
  chamado_id    uuid,
  perfil_lead   text,
  interesse     text,
  campos        jsonb not null default '{}'::jsonb,
  registrado_em timestamptz not null default now()
);

comment on table public.wa_perfil_historico is
  'Cada versão do perfil levantado pela IA do WhatsApp (append-only; nunca apaga). Alimentada por gatilho em wa_conversas.';

create index if not exists wa_perfil_historico_tel_em on public.wa_perfil_historico (telefone, registrado_em desc);
create index if not exists wa_perfil_historico_user_em on public.wa_perfil_historico (user_id, registrado_em desc) where user_id is not null;
create index if not exists wa_perfil_historico_chamado on public.wa_perfil_historico (chamado_id) where chamado_id is not null;

alter table public.wa_perfil_historico enable row level security;
-- Sem política: só o servidor (service role) e as funções SECURITY DEFINER abaixo leem.
revoke all on public.wa_perfil_historico from anon, authenticated;

-- "busca=imovel; objetivo=alugar; capital=120000" → {"busca":"imovel","objetivo":"alugar","capital":"120000"}
create or replace function public.wa_perfil_campos(p text)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select coalesce(jsonb_object_agg(lower(trim(split_part(kv, '=', 1))), trim(substring(kv from position('=' in kv) + 1))), '{}'::jsonb)
    from unnest(string_to_array(coalesce(p, ''), ';')) kv
   where position('=' in kv) > 1 and trim(substring(kv from position('=' in kv) + 1)) not in ('', '?');
$$;

create or replace function public.wa_perfil_registrar_versao()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.perfil_lead is null and new.interesse is null then return new; end if;
  if tg_op = 'UPDATE'
     and new.perfil_lead is not distinct from old.perfil_lead
     and new.interesse is not distinct from old.interesse then
    return new;
  end if;
  insert into public.wa_perfil_historico (telefone, user_id, chamado_id, perfil_lead, interesse, campos, registrado_em)
  values (new.telefone, new.user_id, new.chamado_id, new.perfil_lead, new.interesse,
          public.wa_perfil_campos(new.perfil_lead), coalesce(new.perfil_em, now()));
  return new;
end;
$$;

revoke all on function public.wa_perfil_registrar_versao() from public, anon, authenticated;

create or replace trigger wa_conversas_perfil_historico
  after insert or update of perfil_lead, interesse on public.wa_conversas
  for each row execute function public.wa_perfil_registrar_versao();

-- Trava de registro permanente (mesma função de 20261212h).
create or replace trigger wa_perfil_historico_nunca_apaga
  before delete on public.wa_perfil_historico for each row execute function public.conversa_nunca_apaga();
create or replace trigger wa_perfil_historico_nunca_trunca
  before truncate on public.wa_perfil_historico for each statement execute function public.conversa_nunca_apaga();

-- Ponto de partida: o perfil que já existe hoje vira a primeira versão (sem duplicar se reaplicado).
insert into public.wa_perfil_historico (telefone, user_id, chamado_id, perfil_lead, interesse, campos, registrado_em)
select w.telefone, w.user_id, w.chamado_id, w.perfil_lead, w.interesse, public.wa_perfil_campos(w.perfil_lead), coalesce(w.perfil_em, w.atualizado_em, now())
  from public.wa_conversas w
 where (w.perfil_lead is not null or w.interesse is not null)
   and not exists (select 1 from public.wa_perfil_historico h where h.telefone = w.telefone);

-- Atendimento: versões do perfil da conversa aberta (só equipe).
create or replace function public.wa_perfil_historico_do_chamado(p_chamado uuid)
returns table (registrado_em timestamptz, perfil_lead text, interesse text, campos jsonb)
language sql
stable
security definer
set search_path = public
as $$
  select h.registrado_em, h.perfil_lead, h.interesse, h.campos
    from public.wa_perfil_historico h
   where h.telefone in (select w.telefone from public.wa_conversas w where w.chamado_id = p_chamado)
     and exists (select 1 from public.perfis p where p.id = auth.uid() and p.role in ('admin', 'analista', 'consultor'))
   order by h.registrado_em desc
   limit 200;
$$;

revoke all on function public.wa_perfil_historico_do_chamado(uuid) from public, anon;
grant execute on function public.wa_perfil_historico_do_chamado(uuid) to authenticated;

-- Cliente 360: a linha do tempo ganha o canal 'perfil' (cada versão do perfil levantado pela IA).
create or replace function public.cliente_linha_do_tempo(uid uuid, p_de timestamptz default null, p_ate timestamptz default null, p_limite int default 3000)
returns table(em timestamptz, canal text, tipo text, resumo text, ref text)
language sql stable
set search_path to 'public', 'pg_temp'
set statement_timeout to '8s'
as $function$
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
    select h.registrado_em, 'perfil', coalesce(h.interesse, 'perfil'), coalesce(h.perfil_lead, ''), h.id::text
      from wa_perfil_historico h where h.user_id = uid or h.telefone in (select telefone from tels)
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
$function$;
