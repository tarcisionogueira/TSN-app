-- Lembrete PPA7D (12/12, varredura): "falou no WhatsApp depois do convite" olhava wa_conversas.criado_em — quem já tinha
-- conversa ANTIGA e falou da palestra depois do convite não saía do público. Passa a olhar a última fala DELES.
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
     and not exists (select 1 from wa_conversas w where w.user_id = c.user_id and w.ultima_msg_deles_em > c.enviado_em)
     and not exists (select 1 from emails_supressao s where s.suprimido and lower(s.destinatario) = c.email)
     and not exists (select 1 from alertas_email a where a.user_id = c.user_id and a.ativo = false)
     and not exists (select 1 from emails_fila f where f.user_id = c.user_id and f.tipo = p_tipo)
     and not exists (select 1 from emails_log l where l.user_id = c.user_id and l.tipo = p_tipo)
   order by pontos desc;
$$;

create or replace function public.campanha_lembrete_descartar(p_origem text, p_tipo text)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare n integer;
begin
  with conv as (
    select l.user_id, lower(l.destinatario) email, min(l.enviado_em) enviado_em, bool_or(l.clicado_em is not null) clicou
      from emails_log l where l.tipo = p_origem and l.user_id is not null group by 1, 2
  ), alvo as (
    select f.id,
           case when c.clicou then 'clicou no convite'
                when exists (select 1 from homio_leads h where lower(h.email) = c.email and h.recebido_em > c.enviado_em) then 'inscreveu-se na LP'
                when exists (select 1 from wa_conversas w where w.user_id = f.user_id and w.ultima_msg_deles_em > c.enviado_em) then 'conversou no WhatsApp'
                when exists (select 1 from alertas_email a where a.user_id = f.user_id and a.ativo = false) then 'descadastrado'
                when exists (select 1 from emails_supressao s where s.suprimido and lower(s.destinatario) = lower(f.destinatario)) then 'suprimido'
           end motivo
      from emails_fila f join conv c on c.user_id = f.user_id
     where f.tipo = p_tipo and f.status = 'pendente'
  )
  update emails_fila f set status = 'descartado', erro = 'lembrete dispensado: ' || a.motivo, processado_em = now()
    from alvo a where a.id = f.id and a.motivo is not null;
  get diagnostics n = row_count;
  return n;
end;
$$;
