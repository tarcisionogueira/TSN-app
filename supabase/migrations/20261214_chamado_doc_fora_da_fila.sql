-- 14/12 (dono): "quando disparar o e-mail pedindo documentação ao leiloeiro, já pode fechar o chamado". Decisão: o
-- chamado de documentos SAI da fila da equipe enquanto espera o leiloeiro (a tela esconde `documentos_leiloeiro`
-- sem `precisa_dono`), e esta reavaliação é quem o devolve — só quando a equipe tem o que fazer. Não fecha no envio
-- porque 5 de 14 pedidos (30 dias) nunca foram respondidos: sem o chamado, ninguém liga para o leiloeiro.
-- Três mudanças na máquina de estados:
--  1. RESPOSTA INCOMPLETA (novo `resposta_incompleta`): o leiloeiro respondeu COM anexo e mesmo assim falta algo do
--     que foi pedido → 🔔 com o que falta. Antes ficava em 'aguardar' para sempre (Feira de Santana, 14/12).
--  2. VENDA DIRETA não tem edital: o regulamento/regras de venda satisfaz o "Edital do leilão" pedido.
--  3. "Ciente" + silêncio: depois de a equipe tirar o sinal de `sem_resposta_2du`, se o leiloeiro seguir sem
--     responder por mais 5 dias, o sinal volta (antes, o mesmo motivo nunca religava — e fora da fila, sumiria).
create or replace function public.chamados_doc_reavaliar(p_imovel uuid default null::uuid, p_seco boolean default true, p_limite integer default 200)
 returns table(chamado_id uuid, imovel_id uuid, acao text, detalhe text)
 language plpgsql
 set search_path to 'public'
as $function$
declare
  c record; v_itens text; pede_mat boolean; pede_ed boolean; pede_rv boolean;
  tem_mat boolean; tem_ed boolean; tem_rv boolean; v_dia date; v_prova text; v_n int;
  v_orgao text; v_parado record; v_falta text;
begin
  if coalesce(auth.role(), 'service_role') in ('anon', 'authenticated') then
    raise exception 'chamados_doc_reavaliar: só o servidor';
  end if;

  for c in
    select ch.id, ch.imovel_id, ch.precisa_dono, ch.precisa_dono_motivo, ch.atualizado_em as ch_atualizado,
           i.ativo, i.fonte, i.data_leilao, i.modalidade,
           coalesce(i.tem_matricula_doc, false) selo_mat, coalesce(i.tem_edital_doc, false) selo_ed
      from chamados ch left join imoveis_leilao i on i.id = ch.imovel_id
     where ch.tipo = 'documentos_leiloeiro' and ch.status = 'aberto'
       and (p_imovel is null or ch.imovel_id = p_imovel)
     order by ch.criado_em
     limit p_limite
  loop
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
    pede_mat := coalesce(v_itens ~ 'matr[ií]c', true);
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
    tem_rv  := tem_rv or c.selo_ed;
    -- (2) venda direta não tem edital: as regras/regulamento da venda fazem o papel dele.
    tem_ed  := tem_ed or c.selo_ed or (c.modalidade = 'venda_direta' and tem_rv);

    if (not pede_mat or tem_mat) and (not pede_ed or tem_ed) and (not pede_rv or tem_rv) then
      chamado_id := c.id; imovel_id := c.imovel_id; acao := 'fechar:documentos_no_lote';
      detalhe := coalesce(v_prova, 'selo do lote (documento por link)'); return next;
      if not p_seco then
        update documentos_aguardando d set pronto_em = now() where d.imovel_id = c.imovel_id and d.pronto_em is null and d.avisado_em is null;
        insert into chamados_mensagens (chamado_id, autor_tipo, autor_nome, conteudo)
        values (c.id, 'sistema', 'Sistema', format('✅ Fechado pela reavaliação: o que foi pedido já está no lote (%s). Quem esperava é avisado e recebe o relatório pronto.', detalhe));
        update chamados set status = 'finalizado', resolucao = 'documentos_no_lote', precisa_dono = false, atualizado_em = now() where id = c.id;
      end if;
      continue;
    end if;

    v_dia := data_leilao_dia(c.data_leilao);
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

    if c.ativo is false then
      chamado_id := c.id; imovel_id := c.imovel_id; acao := 'alerta:inativo_com_leilao_futuro';
      detalhe := format('leilão %s', to_char(v_dia, 'DD/MM/YYYY')); return next;
      continue;
    end if;

    select string_agg(distinct p.destinatario_email, ', ') into v_orgao
      from documental_pedidos_leiloeiro p
     where p.chamado_id = c.id and p.status <> 'descartado' and p.destinatario_email ~* '\.gov\.br$';
    if v_orgao is not null then
      chamado_id := c.id; imovel_id := c.imovel_id; acao := 'dono:destinatario_orgao_publico';
      detalhe := v_orgao; return next;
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

    -- (1) respondeu COM anexo e ainda falta: a equipe confere o que chegou (pode ter vindo com outro nome) e pede o resto.
    if exists (select 1 from documental_pedidos_leiloeiro p
                where p.chamado_id = c.id and p.respondido_em is not null and coalesce(p.anexos_recebidos, 0) > 0) then
      v_falta := concat_ws(' e ', case when pede_mat and not tem_mat then 'matrícula' end,
                                  case when pede_ed and not tem_ed then 'edital' end,
                                  case when pede_rv and not tem_rv then 'regras de venda' end);
      chamado_id := c.id; imovel_id := c.imovel_id; acao := 'dono:resposta_incompleta'; detalhe := v_falta; return next;
      if not p_seco and coalesce(c.precisa_dono_motivo, '') <> 'resposta_incompleta' then
        update chamados set precisa_dono = true, precisa_dono_motivo = 'resposta_incompleta',
               precisa_dono_detalhe = format('O leiloeiro respondeu, mas falta %s. Confira os anexos (pode ter vindo com outro nome) e peça o que faltar.', v_falta),
               atualizado_em = now() where id = c.id;
      end if;
      continue;
    end if;

    select count(*) into v_n
      from documental_pedidos_leiloeiro p
     where p.chamado_id = c.id and p.status = 'enviado' and p.respondido_em is null
       and (select count(*) from generate_series(p.criado_em::date + 1, current_date, interval '1 day') g where extract(isodow from g) < 6) >= 2;
    if v_n > 0 then
      chamado_id := c.id; imovel_id := c.imovel_id; acao := 'dono:sem_resposta_2du'; detalhe := format('%s pedido(s) sem resposta', v_n); return next;
      if not p_seco and (coalesce(c.precisa_dono_motivo, '') not in ('sem_resposta_2du', 'resposta_sem_anexo')
                         -- (3) a equipe deu "Ciente" e o leiloeiro segue mudo há 5 dias: o sinal volta.
                         or (c.precisa_dono_motivo = 'sem_resposta_2du' and not coalesce(c.precisa_dono, false)
                             and c.ch_atualizado < now() - interval '5 days')) then
        update chamados set precisa_dono = true, precisa_dono_motivo = 'sem_resposta_2du',
               precisa_dono_detalhe = case when c.precisa_dono_motivo = 'sem_resposta_2du'
                                           then 'O leiloeiro segue sem responder: tentar de novo por telefone/WhatsApp ou fechar o chamado.'
                                           else 'Leiloeiro não respondeu o e-mail em 2 dias úteis: ligar ou mandar WhatsApp.' end,
               atualizado_em = now() where id = c.id;
      end if;
      continue;
    end if;

    chamado_id := c.id; imovel_id := c.imovel_id; acao := 'aguardar'; detalhe := null; return next;
  end loop;

  if not p_seco and p_imovel is null then
    perform registrar_heartbeat('chamados_doc_reavaliar', 'varredura completa');
  end if;
end $function$;
