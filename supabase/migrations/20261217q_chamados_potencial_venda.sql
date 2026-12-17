-- 17/12 — filtro "Compra" do Atendimento mais preciso (dono: "pode ajustar o filtro de compra").
-- A regra anterior (interesse em produto + quente OU morno) contava 35 de 59 chamados: lead de palestra marcado como
-- curso/e-book e morno entrava como compra. Agora compra = INTERESSE VALIDADO, que tem três rastros:
--   (a) a IA mandou a escolha "Quero comprar · Falar com atendente" (só sai depois de validar o interesse, 0c0e0bb8);
--   (b) a pessoa foi escalada pedindo atendente sobre um produto (motivo 'quer falar com atendente sobre …');
--   (c) temperatura quente (= pediu preço, link ou forma de pagamento, ou disse que quer comprar) — a tela aplica.
-- Função nova porque a de 20261217p muda de tipo de retorno (create or replace não troca colunas; DROP fica com o dono).
create or replace function public.chamados_potencial_venda(p_ids uuid[])
returns table(chamado_id uuid, interesse text, caminho text, validado boolean)
language sql
stable
security definer
set search_path to 'public'
as $$
  select c.id,
         w.interesse,
         coalesce(nullif(p.perfil_ia->>'caminho', ''), nullif(w.dossie->>'caminho', '')) as caminho,
         coalesce(w.escalada_motivo like 'quer falar com atendente sobre%', false)
           or exists (select 1 from public.wa_mensagens m
                       where m.telefone = w.telefone and m.direcao = 'enviada'
                         and m.texto like '%[Quero comprar · Falar com atendente]%'
                         and m.criado_em >= c.criado_em) as validado
    from public.chamados c
    left join lateral (
      select x.interesse, x.dossie, x.telefone, x.escalada_motivo from public.wa_conversas x
       where x.chamado_id = c.id order by x.atualizado_em desc nulls last limit 1) w on true
    left join public.perfis p on p.id = c.user_id
   where c.id = any(p_ids)
     and (public.is_admin() or public.is_equipe());
$$;

revoke execute on function public.chamados_potencial_venda(uuid[]) from public, anon;
grant execute on function public.chamados_potencial_venda(uuid[]) to authenticated;
