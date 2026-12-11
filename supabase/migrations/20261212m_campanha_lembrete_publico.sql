-- LEMBRETE DA PALESTRA PPA7D (11/12, dono: "prepara o lembrete para segunda"). Público = quem recebeu o convite
-- (`p_origem`, ex. 'campanha_ppa7d'), MENOS: quem clicou, quem se inscreveu na LP depois do convite (homio_leads por
-- e-mail), quem falou da palestra no WhatsApp, e-mail suprimido, descadastrado e quem já tem o lembrete (`p_tipo`) na
-- fila ou no log (idempotente). `abriu` separa as duas versões do texto. Só o servidor executa.

create or replace function public.campanha_lembrete_publico(p_origem text, p_tipo text)
returns table (user_id uuid, email text, nome text, abriu boolean, pontos integer)
language sql
stable
security definer
set search_path = public
as $$
  with conv as (
    select distinct on (l.user_id) l.user_id, lower(l.destinatario) email, l.enviado_em,
           bool_or(l.aberto_em is not null) over (partition by l.user_id) abriu,
           bool_or(l.clicado_em is not null) over (partition by l.user_id) clicou
      from emails_log l
     where l.tipo = p_origem and l.user_id is not null and l.status in ('entregue', 'enviado')
     order by l.user_id, l.enviado_em
  )
  select c.user_id, c.email, p.nome, c.abriu,
         coalesce((select f.prioridade from emails_fila f where f.user_id = c.user_id and f.tipo = p_origem limit 1), 1)
           + case when c.abriu then 100 else 0 end as pontos
    from conv c join perfis p on p.id = c.user_id
   where not c.clicou
     and p.ativo and p.role = 'explorador'
     and not exists (select 1 from homio_leads h where lower(h.email) = c.email and h.recebido_em > c.enviado_em)
     and not exists (select 1 from wa_conversas w where w.user_id = c.user_id and w.criado_em > c.enviado_em)
     and not exists (select 1 from emails_supressao s where s.suprimido and lower(s.destinatario) = c.email)
     and not exists (select 1 from alertas_email a where a.user_id = c.user_id and a.ativo = false)
     and not exists (select 1 from emails_fila f where f.user_id = c.user_id and f.tipo = p_tipo)
     and not exists (select 1 from emails_log l where l.user_id = c.user_id and l.tipo = p_tipo)
   order by pontos desc;
$$;

revoke all on function public.campanha_lembrete_publico(text, text) from public, anon, authenticated;
