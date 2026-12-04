-- CHAMADO DE DOCUMENTOS COMO MÁQUINA DE ESTADOS (04/12, arena do dono sobre a operação dos chamados).
--
-- Medido em 04/12: 6 chamados "Documentos do leiloeiro" abertos, e NENHUM deveria estar. Dois com matrícula e
-- edital já no lote (o gatilho só fecha quando o anexo INSERIDO é do tipo pedido; a resposta caiu como 'outro'
-- por 409 porque a coleta já tinha trazido); dois de lote encerrado; um pedido a e-mail de órgão público (PGFN,
-- venda direta sem leiloeiro); e um com resposta SEM anexo ("leilão cancelado por decisão judicial") que o inbound
-- descartava em silêncio. Fechar por EVENTO deixa esses buracos; aqui o chamado é REAVALIADO pelo estado do lote.
--
-- `chamados_doc_reavaliar(p_imovel, p_seco)` roda no fim de cada resposta de leiloeiro (inbound) e 1x/dia no
-- avisar-documentos-cron. Altera chamado e pedidos, NUNCA o lote. Cada fechamento grava a prova numa mensagem
-- 'sistema'. O que é ambíguo sobe ao dono por `precisa_dono` (+ motivo) — não fecha.
-- Ordem das regras:
--   (a) tudo o que foi pedido coberto (selo/anexo do lote)      → fecha 'documentos_no_lote' (marca pronto_em p/ o aviso)
--   (b) lote inativo com leilão já passado                       → fecha 'lote_encerrado', sem aviso
--   (c) lote inativo com leilão FUTURO                           → não fecha; só alerta (pode ser falha de captura)
--   (d) pedido a órgão público (.gov.br) ou fonte COMPREI         → pedidos 'descartado', precisa_dono (sem leiloeiro)
--   (e) pedido enviado há 2+ dias úteis sem resposta              → precisa_dono 'sem_resposta_2du'
--   + pedido duplicado (mesmo destinatário, < 48 h do mais novo, sem resposta) → 'descartado'
-- `precisa_dono` não é religado para o MESMO motivo depois que o dono o dispensou (motivo fica gravado).

alter table public.chamados add column if not exists resolucao text;
alter table public.chamados add column if not exists precisa_dono boolean not null default false;
alter table public.chamados add column if not exists precisa_dono_motivo text;
alter table public.chamados add column if not exists precisa_dono_detalhe text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'chamados_resolucao_ck') then
    alter table public.chamados add constraint chamados_resolucao_ck
      check (resolucao is null or resolucao in ('documentos_no_lote','lote_encerrado','sem_leiloeiro','cancelamento_confirmado','fechado_pela_equipe'));
  end if;
end $$;
create index if not exists chamados_precisa_dono_idx on public.chamados (precisa_dono) where precisa_dono;

-- Aviso MANUAL no lote (suspensão/adiamento confirmado pela equipe). O coletor não toca nesta tabela, então a
-- marcação sobrevive à próxima coleta. Texto é NOSSO (padrão), nunca o texto livre do e-mail do leiloeiro.
create table if not exists public.lote_aviso_manual (
  imovel_id uuid primary key references public.imoveis_leilao(id),
  texto text not null,
  ate date,
  criado_por uuid,
  criado_em timestamptz not null default now()
);
alter table public.lote_aviso_manual enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname='public' and tablename='lote_aviso_manual' and policyname='lote_aviso_manual_leitura') then
    create policy lote_aviso_manual_leitura on public.lote_aviso_manual for select using (true);
  end if;
end $$;

-- data_leilao do acervo é TEXTO (ISO ou dd/mm/aaaa). Ilegível → null.
create or replace function public.data_leilao_dia(p text) returns date language sql immutable as $$
  select case
    when p ~ '^\d{4}-\d{2}-\d{2}' then left(p, 10)::date
    when p ~ '^\d{2}/\d{2}/\d{4}' then to_date(left(p, 10), 'DD/MM/YYYY')
  end
$$;

create or replace function public.chamados_doc_reavaliar(p_imovel uuid default null, p_seco boolean default true, p_limite int default 200)
returns table (chamado_id uuid, imovel_id uuid, acao text, detalhe text)
language plpgsql security invoker set search_path = public as $$
declare
  c record; v_itens text; pede_mat boolean; pede_ed boolean; pede_rv boolean;
  tem_mat boolean; tem_ed boolean; tem_rv boolean; v_dia date; v_prova text; v_n int;
  v_orgao text; v_parado record;
begin
  if coalesce(auth.role(), 'service_role') in ('anon', 'authenticated') then
    raise exception 'chamados_doc_reavaliar: só o servidor';
  end if;

  for c in
    select ch.id, ch.imovel_id, ch.precisa_dono, ch.precisa_dono_motivo, i.ativo, i.fonte, i.data_leilao,
           coalesce(i.tem_matricula_doc, false) selo_mat, coalesce(i.tem_edital_doc, false) selo_ed
      from chamados ch left join imoveis_leilao i on i.id = ch.imovel_id
     where ch.tipo = 'documentos_leiloeiro' and ch.status = 'aberto'
       and (p_imovel is null or ch.imovel_id = p_imovel)
     order by ch.criado_em
     limit p_limite
  loop
    -- Duplicatas: o mesmo pedido saiu 2x ao mesmo endereço em < 48 h e nenhum foi respondido.
    for v_parado in
      select p.id from documental_pedidos_leiloeiro p
       where p.chamado_id = c.id and p.respondido_em is null and p.status in ('enviado','represado','aguardando','sem_contato')
         and exists (select 1 from documental_pedidos_leiloeiro q
                      where q.chamado_id = c.id and q.id <> p.id and q.criado_em > p.criado_em
                        and q.criado_em < p.criado_em + interval '48 hours'
                        and coalesce(q.destinatario_email,'') = coalesce(p.destinatario_email,''))
    loop
      chamado_id := c.id; imovel_id := c.imovel_id; acao := 'descartar_duplicado'; detalhe := v_parado.id::text; return next;
      if not p_seco then update documental_pedidos_leiloeiro set status = 'descartado' where id = v_parado.id; end if;
    end loop;

    select lower(string_agg(x, ' ')) into v_itens
      from documental_pedidos_leiloeiro p, jsonb_array_elements_text(coalesce(p.itens_pedidos, '[]'::jsonb)) x
     where p.chamado_id = c.id;
    pede_mat := coalesce(v_itens ~ 'matr[ií]c', true);   -- sem pedido ligado: o mínimo é matrícula + edital
    pede_ed  := coalesce(v_itens ~ 'edital', true);
    pede_rv  := coalesce(v_itens ~ 'regras de venda', false);
    select coalesce(bool_or(a.tipo = 'matricula'), false), coalesce(bool_or(a.tipo = 'edital'), false),
           coalesce(bool_or(a.tipo in ('regras_venda','regras','edital')), false),
           string_agg(a.tipo || ' ' || left(a.id::text, 8) || coalesce(case when a.origem_url like 'email-leiloeiro:%' then ' (leiloeiro por e-mail)'
                                                                            when a.role_criador in ('admin','analista','advogado') then ' (equipe)' end, ' (coleta)'), ', ')
                        filter (where a.tipo in ('matricula','edital','regras_venda','regras'))
      into tem_mat, tem_ed, tem_rv, v_prova
      from imovel_anexos a where a.imovel_id = c.imovel_id;
    tem_mat := tem_mat or c.selo_mat;
    tem_ed  := tem_ed or c.selo_ed;
    tem_rv  := tem_rv or c.selo_ed;

    -- (a) tudo o que foi pedido já está no lote.
    if (not pede_mat or tem_mat) and (not pede_ed or tem_ed) and (not pede_rv or tem_rv) then
      chamado_id := c.id; imovel_id := c.imovel_id; acao := 'fechar:documentos_no_lote';
      detalhe := coalesce(v_prova, 'selo do lote (documento por link)'); return next;
      if not p_seco then
        -- Quem esperava é avisado pelo trilho que já existe (avisar-documentos-cron entrega o relatório pronto).
        update documentos_aguardando d set pronto_em = now() where d.imovel_id = c.imovel_id and d.pronto_em is null and d.avisado_em is null;
        insert into chamados_mensagens (chamado_id, autor_tipo, autor_nome, conteudo)
        values (c.id, 'sistema', 'Sistema', format('✅ Fechado pela reavaliação: o que foi pedido já está no lote (%s). Quem esperava é avisado e recebe o relatório pronto.', detalhe));
        update chamados set status = 'finalizado', resolucao = 'documentos_no_lote', precisa_dono = false, atualizado_em = now() where id = c.id;
      end if;
      continue;
    end if;

    v_dia := data_leilao_dia(c.data_leilao);
    -- (b) lote encerrado: leilão passou e saiu do ar.
    if c.ativo is false and (v_dia is null or v_dia < current_date) then
      chamado_id := c.id; imovel_id := c.imovel_id; acao := 'fechar:lote_encerrado';
      detalhe := format('lote inativo, leilão %s', coalesce(to_char(v_dia, 'DD/MM/YYYY'), 'sem data')); return next;
      if not p_seco then
        update documentos_aguardando d set avisado_em = now(), aviso_erro = 'lote encerrado: sem aviso'
         where d.imovel_id = c.imovel_id and d.avisado_em is null;
        insert into chamados_mensagens (chamado_id, autor_tipo, autor_nome, conteudo)
        values (c.id, 'sistema', 'Sistema', format('🗂️ Fechado pela reavaliação: %s. Os documentos não chegaram a tempo e não há relatório a entregar.', detalhe));
        update chamados set status = 'finalizado', resolucao = 'lote_encerrado', precisa_dono = false, atualizado_em = now() where id = c.id;
      end if;
      continue;
    end if;

    -- (c) inativo com leilão futuro: pode ser falha de captura. Não fecha.
    if c.ativo is false then
      chamado_id := c.id; imovel_id := c.imovel_id; acao := 'alerta:inativo_com_leilao_futuro';
      detalhe := format('leilão %s', to_char(v_dia, 'DD/MM/YYYY')); return next;
      continue;
    end if;

    -- (d) não há leiloeiro a quem pedir (órgão público / venda direta da PGFN).
    select string_agg(distinct p.destinatario_email, ', ') into v_orgao
      from documental_pedidos_leiloeiro p
     where p.chamado_id = c.id and (p.destinatario_email ~* '\.gov\.br$' or c.fonte = 'COMPREI');
    if v_orgao is not null or c.fonte = 'COMPREI' then
      chamado_id := c.id; imovel_id := c.imovel_id; acao := 'dono:destinatario_orgao_publico';
      detalhe := coalesce(v_orgao, c.fonte); return next;
      if not p_seco then
        update documental_pedidos_leiloeiro p set status = 'descartado'
         where p.chamado_id = c.id and p.respondido_em is null and p.status in ('enviado','represado','aguardando','sem_contato');
        if coalesce(c.precisa_dono_motivo, '') <> 'destinatario_orgao_publico' then
          update chamados set precisa_dono = true, precisa_dono_motivo = 'destinatario_orgao_publico', resolucao = 'sem_leiloeiro',
                 precisa_dono_detalhe = 'Venda direta de órgão público (sem leiloeiro a quem pedir). Matrícula pelo cartório/ONR ou edital no portal do órgão, se um cliente precisar.',
                 atualizado_em = now() where id = c.id;
          insert into chamados_mensagens (chamado_id, autor_tipo, autor_nome, conteudo)
          values (c.id, 'sistema', 'Sistema', format('🏛️ O pedido foi a um órgão público (%s), não a um leiloeiro: não haverá resposta. Pedidos descartados; o dono decide se busca a matrícula no cartório/ONR.', detalhe));
        end if;
      end if;
      continue;
    end if;

    -- (e) pedido enviado há 2+ dias úteis sem resposta → ligar/WhatsApp.
    select count(*) into v_n
      from documental_pedidos_leiloeiro p
     where p.chamado_id = c.id and p.status = 'enviado' and p.respondido_em is null
       and (select count(*) from generate_series(p.criado_em::date + 1, current_date, interval '1 day') g where extract(isodow from g) < 6) >= 2;
    if v_n > 0 then
      chamado_id := c.id; imovel_id := c.imovel_id; acao := 'dono:sem_resposta_2du'; detalhe := format('%s pedido(s) sem resposta', v_n); return next;
      if not p_seco and coalesce(c.precisa_dono_motivo, '') not in ('sem_resposta_2du', 'resposta_sem_anexo') then
        update chamados set precisa_dono = true, precisa_dono_motivo = 'sem_resposta_2du',
               precisa_dono_detalhe = 'Leiloeiro não respondeu o e-mail em 2 dias úteis: ligar ou mandar WhatsApp.', atualizado_em = now() where id = c.id;
      end if;
      continue;
    end if;

    chamado_id := c.id; imovel_id := c.imovel_id; acao := 'aguardar'; detalhe := null; return next;
  end loop;

  -- Só a varredura COMPLETA carimba: a chamada por lote (inbound) não pode esconder a diária parada.
  if not p_seco and p_imovel is null then
    perform registrar_heartbeat('chamados_doc_reavaliar', 'varredura completa');
  end if;
end $$;

-- Ritual 1b: verde = as 4 primeiras linhas com 0. As demais são informativas.
create or replace function public.chamados_documentos_saude()
returns table (item text, valor bigint, status text)
language sql stable security invoker set search_path = public as $$
  with abertos as (
    select ch.*, i.ativo, i.tem_matricula_doc, i.tem_edital_doc, data_leilao_dia(i.data_leilao) dia
      from chamados ch left join imoveis_leilao i on i.id = ch.imovel_id
     where ch.tipo = 'documentos_leiloeiro' and ch.status = 'aberto'
  )
  select 'aberto com matrícula e edital no lote', count(*) filter (where tem_matricula_doc and tem_edital_doc),
         case when count(*) filter (where tem_matricula_doc and tem_edital_doc) = 0 then 'ok' else 'alerta' end from abertos
  union all
  select 'aberto com lote encerrado', count(*) filter (where ativo is false and (dia is null or dia < current_date)),
         case when count(*) filter (where ativo is false and (dia is null or dia < current_date)) = 0 then 'ok' else 'alerta' end from abertos
  union all
  select 'precisa_dono há mais de 24 h', count(*) filter (where precisa_dono and atualizado_em < now() - interval '24 hours'),
         case when count(*) filter (where precisa_dono and atualizado_em < now() - interval '24 hours') = 0 then 'ok' else 'alerta' end from abertos
  union all
  select 'reavaliação parada (horas desde a última)',
         coalesce(extract(epoch from now() - (select ultimo_em from sistema_heartbeat where chave = 'chamados_doc_reavaliar')) / 3600, 9999)::bigint,
         case when (select ultimo_em from sistema_heartbeat where chave = 'chamados_doc_reavaliar') > now() - interval '30 hours' then 'ok' else 'alerta' end
  union all
  select 'abertos (total)', count(*), 'info' from abertos
  union all
  select 'pedidos a órgão público (30 dias)', count(*), 'info' from documental_pedidos_leiloeiro
   where criado_em > now() - interval '30 days' and destinatario_email ~* '\.gov\.br$'
  union all
  select 'fechados 7 dias: ' || coalesce(resolucao, '(sem tipo)'), count(*), 'info' from chamados
   where tipo = 'documentos_leiloeiro' and status = 'finalizado' and atualizado_em > now() - interval '7 days'
   group by resolucao
$$;
