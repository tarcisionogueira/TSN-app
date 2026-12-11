-- BUG BOUNTY DO FLUXO DE PAGAMENTO DA SEMANA (11/12, pedido do dono). Só create/replace e índice:
-- o REVOKE do vídeo das aulas (achado crítico) fica com o dono — ver o fim deste arquivo.

-- 1) GATEWAY PRINCIPAL LEGÍVEL POR QUEM PAGA. `config_financeira` só abre para admin (RLS), e o front lia a
--    tabela direto: para o cliente (anônimo ou logado) a leitura vinha VAZIA sem erro e o código entendia
--    "MP primeiro". Resultado: o "Asaas primeiro" de 11/12 só valia para o próprio dono. Esta função devolve
--    só o nome do gateway, nada mais da tabela.
create or replace function public.gateway_principal()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case when exists (select 1 from config_financeira where gateway = 'mp' and ativo = false)
              then 'asaas' else 'mp' end;
$$;
grant execute on function public.gateway_principal() to anon, authenticated;

-- 2) CURSO PAGO NÃO É DO PLANO INVESTIDOR PRO. Desde 13/09 o top2 paga o curso com desconto (checkout e
--    comprar_produto_iniciar cobram a diferença; Curso.jsx e ProdutoPublico.jsx não liberam), mas o servidor
--    liberava o vídeo a qualquer top2. Fica valendo o que o curso declara em planos_gratis.
create or replace function public.aula_pode_assistir(p_aula uuid, p_user uuid)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  with a as (
    select al.id, al.curso_id, coalesce(al.gratis, false) as gratis
      from public.aulas_admin al where al.id = p_aula
  ),
  c as (
    select cu.id, coalesce(cu.gratuito, false) as gratuito,
           coalesce(cu.planos_gratis, '{}'::text[]) as planos_gratis
      from public.cursos_admin cu join a on a.curso_id = cu.id
  ),
  u as (select p.role from public.perfis p where p.id = p_user)
  select case
    when not exists (select 1 from a) then false
    when (select gratuito from c) then true
    when (select gratis from a)   then true
    when exists (select 1 from public.compras_produtos cp
                  where cp.user_id = p_user and cp.produto_tipo = 'curso'
                    and cp.produto_id = (select curso_id from a)
                    and cp.status = 'ativo') then true
    when (select role from u) in ('assessorado','assessorado_anual',
                                  'clube','clube_anual','analista','consultor','advogado','admin')
      then true
    when exists (select 1 from c where (select role from u) = any (c.planos_gratis)) then true
    when (select role from u) = 'top2'
         and exists (select 1 from c where 'top2_anual' = any (c.planos_gratis)) then true
    else false
  end;
$function$;

-- 3) PIX ESTÁTICO: um pedido aberto por arrematação (dois cliques simultâneos não criam dois).
create unique index if not exists honorario_pix_pedidos_um_aberto
  on public.honorario_pix_pedidos (arrematacao_id) where status in ('aguardando','ambiguo');

-- 4) CONCILIAÇÃO DO PIX ESTÁTICO, à prova de um pedido ruim:
--    - cada pedido roda no seu próprio bloco: um erro (teto do honorário, honorário já quitado à mão) marca SÓ
--      aquele pedido como 'erro' e os outros seguem — antes, um erro desfazia a baixa de todos, todo dia;
--    - honorário já quitado por outro meio cancela o pedido em vez de tentar baixar de novo;
--    - o valor do pedido precisa caber no saldo de agora;
--    - DOIS pedidos abertos com o mesmo valor = ambíguo (o crédito não diz de quem é);
--    - pedido com mais de 30 dias expira (não casa com crédito de outra coisa meses depois);
--    - a guarda olha o papel da chamada (antes comparava current_user, que numa SECURITY DEFINER é sempre o dono).
create or replace function public.honorario_pix_conciliar()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  p record;
  cand uuid[];
  lan record;
  rec_id uuid;
  arr record;
  saldo numeric;
  baixados jsonb := '[]'::jsonb;
  ambiguos int := 0;
  erros int := 0;
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') then
    raise exception 'honorario_pix_conciliar: somente o servidor';
  end if;
  if not exists (select 1 from regra_negocio where chave = 'honorario.pix_estatico_acima_teto_boleto' and ativo) then
    return jsonb_build_object('baixados', '[]'::jsonb, 'ambiguos', 0, 'regra', 'desligada');
  end if;

  update honorario_pix_pedidos set status = 'cancelado', observacao = 'expirado: 30 dias sem crédito correspondente'
   where status in ('aguardando','ambiguo') and criado_em < now() - interval '30 days';

  for p in select * from honorario_pix_pedidos where status in ('aguardando','ambiguo') order by criado_em loop
    begin
      select a.honorarios_valor, a.honorarios_status into arr from arrematacoes a where a.id = p.arrematacao_id;
      select coalesce(arr.honorarios_valor, 0) - coalesce(sum(r.valor), 0) into saldo
        from honorarios_recebimentos r where r.arrematacao_id = p.arrematacao_id and r.status = 'confirmado';
      if arr.honorarios_status in ('pago', 'distribuido') or saldo <= 0 then
        update honorario_pix_pedidos set status = 'cancelado', observacao = 'honorário já quitado por outro meio' where id = p.id;
        continue;
      end if;
      if p.valor > saldo + 0.01 then
        update honorario_pix_pedidos set status = 'cancelado', observacao = 'saldo mudou: pedido maior que o saldo atual' where id = p.id;
        continue;
      end if;
      if exists (select 1 from honorario_pix_pedidos o where o.id <> p.id and o.valor = p.valor
                  and o.status in ('aguardando','ambiguo')) then
        update honorario_pix_pedidos set status = 'ambiguo',
               observacao = 'outro pedido aberto com o mesmo valor — o crédito não diz de quem é; confirmar à mão'
         where id = p.id;
        ambiguos := ambiguos + 1;
        continue;
      end if;

      select array_agg(l.id) into cand
        from conciliacao_lancamento l
       where l.banco = 'Banco Inter' and l.direcao = 'entrada' and upper(coalesce(l.metodo,'')) = 'PIX'
         and l.descricao not ilike '%devolvid%'
         and round(l.valor_bruto, 2) = p.valor
         and l.data >= (p.criado_em at time zone 'America/Sao_Paulo')::date
         and not exists (select 1 from honorarios_recebimentos r where r.gateway_payment_id = 'inter:' || l.chave_origem)
         and not exists (select 1 from honorario_pix_pedidos o where o.lancamento_id = l.id);

      if coalesce(array_length(cand, 1), 0) = 1 then
        select * into lan from conciliacao_lancamento where id = cand[1];
        insert into honorarios_recebimentos (arrematacao_id, metodo, valor, status, justificativa, gateway_payment_id,
                                             valor_liquido, compensado_em, em_poder)
        values (p.arrematacao_id, 'pix_externo', p.valor, 'confirmado',
                left('Pix estático conciliado pelo extrato do Banco Inter em ' || to_char(lan.data, 'DD/MM/YYYY') || ' — ' || coalesce(lan.descricao, ''), 500),
                'inter:' || lan.chave_origem, p.valor, now(), 'plataforma')
        returning id into rec_id;
        update honorario_pix_pedidos
           set status = 'conciliado', lancamento_id = lan.id, recebimento_id = rec_id, conciliado_em = now(), observacao = null
         where id = p.id;
        baixados := baixados || jsonb_build_object('arrematacao_id', p.arrematacao_id, 'valor', p.valor, 'data', lan.data);
      elsif coalesce(array_length(cand, 1), 0) > 1 then
        update honorario_pix_pedidos
           set status = 'ambiguo', observacao = array_length(cand, 1) || ' créditos Pix com o mesmo valor — confirmar à mão'
         where id = p.id;
        ambiguos := ambiguos + 1;
      end if;
    exception when others then
      update honorario_pix_pedidos set status = 'ambiguo', observacao = left('erro na baixa automática: ' || sqlerrm, 300)
       where id = p.id;
      erros := erros + 1;
    end;
  end loop;

  return jsonb_build_object('baixados', baixados, 'ambiguos', ambiguos, 'erros', erros,
    'aguardando', (select count(*) from honorario_pix_pedidos where status = 'aguardando'),
    'para_conferir', (select coalesce(jsonb_agg(jsonb_build_object('pedido', id, 'arrematacao_id', arrematacao_id, 'valor', valor, 'observacao', observacao)), '[]'::jsonb)
                        from honorario_pix_pedidos where status = 'ambiguo'));
end $$;
revoke execute on function public.honorario_pix_conciliar() from public, anon, authenticated;

-- ── FICA COM O DONO (REVOKE): o vídeo das aulas pagas está legível por qualquer anônimo ──────────────────────
-- A migração anon_select_ebooks_aulas_admin (12/09) deu `grant select on public.aulas_admin to anon` — grant de
-- TABELA cobre todas as colunas e desfez o revoke de coluna de 03/09. Rodar no SQL Editor:
--   revoke select on public.aulas_admin from anon;
--   grant select (id, curso_id, modulo, titulo, descricao, duracao, gratis, ordem, materiais) on public.aulas_admin to anon;
-- Conferir depois: select has_column_privilege('anon','public.aulas_admin','video_url','SELECT');  -- deve dar false

-- 5) EDITOR DE CURSO NO ADMIN LÊ AS AULAS COM O VÍDEO. `authenticated` não lê `video_url` (revoke de coluna de 03/09),
--    então o `select('*')` do Admin dava 42501, o editor abria SEM AULAS e salvar apagava todas (com o progresso dos
--    alunos). Esta função entrega as aulas inteiras só a admin.
create or replace function public.aulas_do_curso_admin(p_curso uuid)
returns setof public.aulas_admin
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'aulas_do_curso_admin: somente admin' using errcode = '42501';
  end if;
  return query select * from public.aulas_admin where curso_id = p_curso order by ordem;
end $$;
grant execute on function public.aulas_do_curso_admin(uuid) to authenticated;
