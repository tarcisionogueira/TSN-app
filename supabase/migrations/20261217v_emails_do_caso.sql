-- 17/12 (dono): "no imóvel da assessoria em andamento, um campo de e-mails de comunicação para ver todos os e-mails
-- enviados referente a esse imóvel — rastreabilidade". Junta, por caso:
--   · tudo de email_caixa ligado ao caso (envios, respostas do escritório/leiloeiro/cartório, acompanhamento);
--   · os envios do mesmo IMÓVEL feitos antes de o caso existir (Apoio jurídico / leiloeiro, caso_emails_enviados),
--     e as respostas a eles.
-- Só a equipe (a tela é da equipe; o cliente não vê a correspondência com o escritório).
create or replace function public.emails_do_caso(p_caso uuid)
returns table(id uuid, criado_em timestamptz, direcao text, de_email text, de_nome text, para text[], cc text[],
              assunto text, texto text, anexos jsonb)
language sql stable security definer set search_path to 'public'
as $$
  with c as (select id, imovel_id from public.casos where id = p_caso),
  envios_lote as (
    select e.id from public.email_caixa e
      join public.caso_emails_enviados x on x.resend_id is not null and x.resend_id = e.resend_email_id
      join c on x.imovel_id::text = c.imovel_id or x.caso_id = c.id
  ),
  ids as (
    select e.id from public.email_caixa e join c on e.caso_id = c.id
    union select id from envios_lote
    union select e.id from public.email_caixa e where e.resposta_de in (select id from envios_lote)
  )
  select e.id, e.criado_em, e.direcao, e.de_email, e.de_nome, e.para, e.cc, e.assunto, left(e.texto, 6000),
         coalesce(e.anexos, '[]'::jsonb)
    from public.email_caixa e
   where e.id in (select id from ids)
     and coalesce(e.pasta, '') <> 'spam'
     and (public.is_admin() or public.is_equipe())
   order by e.criado_em desc
   limit 300;
$$;
revoke execute on function public.emails_do_caso(uuid) from public, anon;
grant execute on function public.emails_do_caso(uuid) to authenticated;
