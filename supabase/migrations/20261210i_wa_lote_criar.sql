-- Cria um lote de envio do WhatsApp oficial numa transação só (10/12). Só o servidor executa:
-- a rota confere antes que quem pede é o dono (admin) e que o modelo está aprovado na Meta.
--
-- Pulados na largada (não viram item): quem pediu para sair (já fora de wa_publico) e quem recebeu
-- ESTE modelo em lote nos últimos 30 dias ou QUALQUER lote nas últimas 48 h — repetição no WhatsApp
-- vira denúncia, e denúncia derruba a qualidade do número.
create or replace function public.wa_lote_criar(
  p_por uuid, p_por_nome text, p_modelo text, p_variaveis jsonb, p_botao_url text,
  p_publico text, p_campanha text, p_desc text
) returns jsonb
language plpgsql security definer
set search_path to 'public'
as $$
declare
  v_id bigint; v_total int; v_publico int;
begin
  select count(*) into v_publico from public.wa_publico(p_publico, p_campanha);
  insert into wa_lotes (criado_por, criado_por_nome, modelo, variaveis, botao_url, publico, publico_desc)
  values (p_por, p_por_nome, p_modelo, coalesce(p_variaveis, '[]'::jsonb), p_botao_url, p_publico, p_desc)
  returning id into v_id;
  insert into wa_lote_itens (lote_id, telefone, nome, user_id, origem)
  select v_id, x.telefone, x.nome, x.user_id, x.origem
    from public.wa_publico(p_publico, p_campanha) x
   where not exists (select 1 from wa_lote_itens i join wa_lotes l on l.id = i.lote_id
                      where i.telefone = x.telefone and i.status = 'enviado'
                        and ((l.modelo = p_modelo and i.enviado_em > now() - interval '30 days')
                             or i.enviado_em > now() - interval '48 hours'));
  get diagnostics v_total = row_count;
  update wa_lotes set total = v_total,
         status = case when v_total = 0 then 'concluido' else 'enviando' end,
         concluido_em = case when v_total = 0 then now() end
   where id = v_id;
  return jsonb_build_object('id', v_id, 'total', v_total, 'publico', v_publico, 'pulados_recentes', v_publico - v_total);
end $$;
revoke execute on function public.wa_lote_criar(uuid, text, text, jsonb, text, text, text, text) from public, anon, authenticated;

create or replace function public.wa_lote_cancelar(p_id bigint)
returns int
language plpgsql security definer
set search_path to 'public'
as $$
declare n int;
begin
  update wa_lote_itens set status = 'cancelado', motivo = 'lote cancelado' where lote_id = p_id and status = 'pendente';
  get diagnostics n = row_count;
  update wa_lotes set status = 'cancelado', concluido_em = now() where id = p_id and status in ('enviando', 'pausado');
  return n;
end $$;
revoke execute on function public.wa_lote_cancelar(bigint) from public, anon, authenticated;

-- Contagem prévia para a tela (sem gravar nada): tamanho do público e quantos o filtro de
-- repetição tiraria com este modelo.
create or replace function public.wa_publico_previa(p_publico text, p_campanha text, p_modelo text)
returns jsonb
language sql stable security definer
set search_path to 'public'
as $$
  select jsonb_build_object(
    'publico', count(*),
    'aptos', count(*) filter (where not exists (
       select 1 from wa_lote_itens i join wa_lotes l on l.id = i.lote_id
        where i.telefone = x.telefone and i.status = 'enviado'
          and ((l.modelo = p_modelo and i.enviado_em > now() - interval '30 days') or i.enviado_em > now() - interval '48 hours'))),
    'campanhas_homio', (select coalesce(jsonb_agg(jsonb_build_object('campanha', campanha, 'n', n) order by n desc), '[]'::jsonb)
                          from (select campanha, count(*) n from homio_leads group by 1) c)
  )
  from public.wa_publico(p_publico, p_campanha) x;
$$;
revoke execute on function public.wa_publico_previa(text, text, text) from public, anon, authenticated;
