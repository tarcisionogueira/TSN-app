-- CAMPANHA DA PALESTRA PPA7D (11/12, dono assinou o Resend Pro e mandou disparar).
--
-- 1) `emails_fila.prioridade`: a fila era só "mais antigo primeiro", e 524 divulgações represadas sairiam antes do
--    convite de uma palestra que acontece em 4 dias. Agora a drenagem ordena por prioridade (maior primeiro) e só
--    depois pela data. Padrão 0 = comportamento antigo para tudo o que já existe.
-- 2) `campanha_publico_quente_frio()`: o público da campanha, do mais quente ao mais frio, com a pontuação que vira a
--    prioridade na fila. Exploradores ativos, com e-mail; fora: contas de teste, e-mail suprimido (bounce/reclamação),
--    quem se descadastrou (alertas_email.ativo = false) e quem já tem este tipo de e-mail na fila ou no log
--    (idempotente: rodar de novo não manda duas vezes). Só o servidor executa.

alter table public.emails_fila add column if not exists prioridade integer not null default 0;
create index if not exists idx_emails_fila_pendentes_prioridade
  on public.emails_fila (prioridade desc, criado_em) where status = 'pendente';

create or replace function public.campanha_publico_quente_frio(p_tipo text)
returns table (user_id uuid, email text, nome text, pontos integer)
language sql
stable
security definer
set search_path = public
as $$
  with base as (
    select p.id, lower(u.email) email, p.nome, u.last_sign_in_at, p.created_at
      from perfis p join auth.users u on u.id = p.id
     where p.ativo and p.role = 'explorador' and u.email is not null
       and p.id::text not in (select e->>'id' from app_config, jsonb_array_elements(value::jsonb) e where key = 'contas_teste')
       and not exists (select 1 from emails_supressao s where s.suprimido and lower(s.destinatario) = lower(u.email))
       and not exists (select 1 from alertas_email a where a.user_id = p.id and a.ativo = false)
       and not exists (select 1 from emails_fila f where f.user_id = p.id and f.tipo = p_tipo)
       and not exists (select 1 from emails_log l where l.user_id = p.id and l.tipo = p_tipo)
  )
  select b.id, b.email, b.nome,
    (coalesce(b.last_sign_in_at > now() - interval '7 days', false)::int * 40
   + coalesce(b.last_sign_in_at > now() - interval '30 days', false)::int * 20
   + least((select count(*) from imovel_visto v where v.user_id = b.id and v.visto_em > now() - interval '30 days'), 10) * 3
   + least((select count(*) from analises_mercado a where a.user_id = b.id), 5) * 5
   + (exists (select 1 from emails_log e where e.user_id = b.id and (e.aberto_em > now() - interval '30 days' or e.clicado_em > now() - interval '30 days')))::int * 15
   + (exists (select 1 from emails_log e where e.user_id = b.id and e.clicado_em > now() - interval '30 days'))::int * 10
   + coalesce(b.created_at > now() - interval '30 days', false)::int * 10)::int as pontos
    from base b
   order by pontos desc, b.created_at desc;
$$;

revoke all on function public.campanha_publico_quente_frio(text) from public, anon, authenticated;
