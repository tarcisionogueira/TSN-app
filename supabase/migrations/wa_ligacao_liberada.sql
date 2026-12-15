-- 15/12 (dono): a lista do Atendimento mostra quem já autorizou a ligação pelo WhatsApp.
-- `ligacao_liberada_ate`: fim da autorização dada pela pessoa ('9999-12-31' = autorizou sempre). Gravada pelo webhook
-- quando ela aceita e conferida com a Meta cada vez que a equipe abre a janela de ligar (api/wa-ligacao.js).
alter table public.wa_conversas
  add column if not exists ligacao_liberada_ate timestamptz;

-- Só a equipe, e só os chamados que ela pode ver (mesma cerca de wa_situacao_do_chamado).
create or replace function public.wa_ligacao_liberadas(p_ids uuid[])
 returns table(chamado_id uuid, liberada_ate timestamptz)
 language sql stable security definer set search_path to 'public'
as $$
  select w.chamado_id, w.ligacao_liberada_ate
    from wa_conversas w
   where w.chamado_id = any(p_ids)
     and w.canal = 'oficial'
     and w.ligacao_liberada_ate > now()
     and exists (select 1 from perfis p where p.id = auth.uid() and p.role in ('admin','analista','consultor'))
     and public.atendente_ve_chamado(w.chamado_id)
$$;
-- Rodado pelo dono em 15/12: sem isto, anônimo podia executar (devolvia vazio).
revoke execute on function public.wa_ligacao_liberadas(uuid[]) from public, anon;
grant execute on function public.wa_ligacao_liberadas(uuid[]) to authenticated;
