-- Lembrete já na fila (11/12) → quem reagiu ao convite ANTES do envio não recebe. A drenagem chama a cada rodada:
-- linha pendente de `p_tipo` cuja pessoa clicou no convite, se inscreveu na LP, falou no WhatsApp depois do convite,
-- descadastrou ou foi suprimida vira `descartado` (com o motivo em `erro`). Devolve quantas descartou.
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
                when exists (select 1 from wa_conversas w where w.user_id = f.user_id and w.criado_em > c.enviado_em) then 'conversou no WhatsApp'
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

revoke all on function public.campanha_lembrete_descartar(text, text) from public, anon, authenticated;
